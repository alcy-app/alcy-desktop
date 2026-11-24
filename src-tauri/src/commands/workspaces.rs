use std::path::PathBuf;
use std::sync::Mutex;

use alcy_domain::{GitIdentity, Workspace, WorkspaceLink, validate_workspace_folder_name};
use alcy_git::{FileDeletion, file_deletion};
use alcy_storage::{
    AgentSessionStore, DiskWorkspaceFiles, RecentWorkspaceEntry, RecentWorkspacesStore,
    ScriptTrustStore, StorageError, WorkspaceLinkStore, WorkspaceStore,
};
use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

use super::agent::{AgentPaths, AgentRuns};
use super::execution_registry::ExecutionRegistry;
use super::flow_execution_registry::FlowExecutionRegistry;
use super::local_git::LocalGitProvider;
use super::workspace_operation_coordinator::WorkspaceOperationCoordinator;

pub(super) const WORKSPACES_FOLDER_NAME: &str = "Alcy Workspaces";
const DEFAULT_WORKSPACE_NAME: &str = "Workspace";
const MAX_NAME_ATTEMPTS: u32 = 1000;

/// Os commands de workspace leem e regravam a lista de recentes (e, ao
/// criar, escolhem o próximo nome de pasta livre). Rodando em
/// `spawn_blocking`, duas chamadas poderiam se cruzar e uma desfazer a
/// gravação da outra; o lock mantém a ordem que antes vinha de rodarem
/// todos na thread principal.
static WORKSPACE_OPERATIONS: Mutex<()> = Mutex::new(());

/// Roda `work` (disco: manifesto, lista de recentes, remoção de pasta) na
/// thread pool de blocking, fora da thread principal da interface, uma
/// operação de workspace por vez.
async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, WorkspaceCommandError> + Send + 'static,
) -> Result<T, WorkspaceCommandError> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = WORKSPACE_OPERATIONS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        work()
    })
    .await
    .unwrap_or_else(|error| {
        Err(WorkspaceCommandError::Storage {
            message: error.to_string(),
        })
    })
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDto {
    pub id: String,
    pub name: String,
    pub root_path: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentWorkspaceDto {
    pub root_path: String,
    pub name: String,
    /// Se o workspace está vinculado a um repositório remoto (tem
    /// `alcy-git-link.json`) — mostra o símbolo de Git na lista sem exigir
    /// que o workspace esteja aberto. Um arquivo de vínculo corrompido ou
    /// ilegível conta como "não vinculado" em vez de derrubar a listagem
    /// inteira por causa de um único workspace.
    pub linked: bool,
}

fn recent_dto(entry: RecentWorkspaceEntry) -> RecentWorkspaceDto {
    let linked = WorkspaceLinkStore::new(entry.root_path.clone())
        .load()
        .ok()
        .flatten()
        .is_some();

    RecentWorkspaceDto {
        root_path: entry.root_path.to_string_lossy().to_string(),
        name: entry.name,
        linked,
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateWorkspaceInput {
    pub id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWorkspaceInput {
    pub root_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameWorkspaceInput {
    pub root_path: String,
    pub name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameWorkspaceFolderInput {
    pub root_path: String,
    pub folder_name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWorkspaceFolderInput {
    pub root_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveWorkspaceInput {
    pub root_path: String,
    pub delete_files: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRemovalOptionsInput {
    pub root_path: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRemovalOptionsDto {
    pub can_delete_files: bool,
    /// Who can, when this person cannot.
    pub owner_name: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum WorkspaceCommandError {
    Invalid { message: String },
    NotAWorkspace { message: String },
    NotOwner { message: String },
    InvalidFolderName { message: String },
    FolderExists { message: String },
    FolderInUse { message: String },
    WorkspaceBusy { message: String },
    Storage { message: String },
}

fn storage_error(error: StorageError) -> WorkspaceCommandError {
    WorkspaceCommandError::Storage {
        message: error.to_string(),
    }
}

pub(super) fn workspace_to_dto(workspace: &Workspace, root_path: String) -> WorkspaceDto {
    WorkspaceDto {
        id: workspace.id.clone(),
        name: workspace.name().to_string(),
        root_path,
    }
}

/// `record_recent` on the blocking pool, ordered with the other workspace
/// operations.
pub(super) async fn record_recent_in_order(
    recent_store: &RecentWorkspacesStore,
    root_path: PathBuf,
    name: String,
) -> Result<(), WorkspaceCommandError> {
    let recent_store = RecentWorkspacesStore::clone(recent_store);
    run_blocking(move || record_recent(&recent_store, root_path, name)).await
}

fn record_recent(
    recent_store: &RecentWorkspacesStore,
    root_path: PathBuf,
    name: String,
) -> Result<(), WorkspaceCommandError> {
    recent_store
        .record(RecentWorkspaceEntry { root_path, name })
        .map(|_| ())
        .map_err(storage_error)
}

/// Primeiro nome livre em `workspaces_root`: "Workspace", "Workspace 2",
/// "Workspace 3"... Só verifica se o diretório já existe (nunca
/// sobrescreve algo que já esteja lá), sem exigir que seja um workspace
/// válido.
fn next_available_workspace(
    workspaces_root: &std::path::Path,
) -> Result<(PathBuf, String), WorkspaceCommandError> {
    next_available_path(workspaces_root, DEFAULT_WORKSPACE_NAME)
}

/// First free folder in `workspaces_root` named `base`, `base 2`, `base 3`...
pub(super) fn next_available_path(
    workspaces_root: &std::path::Path,
    base: &str,
) -> Result<(PathBuf, String), WorkspaceCommandError> {
    for attempt in 1..=MAX_NAME_ATTEMPTS {
        let name = if attempt == 1 {
            base.to_string()
        } else {
            format!("{base} {attempt}")
        };
        let path = workspaces_root.join(&name);
        if !path.exists() {
            return Ok((path, name));
        }
    }

    Err(WorkspaceCommandError::Storage {
        message: format!(
            "não foi possível achar um nome livre em {}",
            workspaces_root.display()
        ),
    })
}

#[tauri::command]
pub async fn create_workspace(
    input: CreateWorkspaceInput,
    app: tauri::AppHandle,
    recent_store: tauri::State<'_, RecentWorkspacesStore>,
    usage: tauri::State<'_, alcy_app::UsageHub>,
    script_trust: tauri::State<'_, ScriptTrustStore>,
) -> Result<WorkspaceDto, WorkspaceCommandError> {
    let recent_store = RecentWorkspacesStore::clone(&recent_store);
    let script_trust = ScriptTrustStore::clone(&script_trust);
    let result = match app.path().document_dir() {
        Ok(documents_dir) => {
            run_blocking(move || {
                create_workspace_inner(input, documents_dir, &recent_store, &script_trust)
            })
            .await
        }
        Err(error) => Err(WorkspaceCommandError::Storage {
            message: error.to_string(),
        }),
    };
    if result.is_ok() {
        usage.record(alcy_app::UsageEvent::WorkspaceOpened {
            kind: alcy_app::WorkspaceOpenKind::Created,
        });
    }
    crate::logging::logged("alcy::workspace", "criar workspace", result)
}

fn create_workspace_inner(
    input: CreateWorkspaceInput,
    documents_dir: PathBuf,
    recent_store: &RecentWorkspacesStore,
    script_trust: &ScriptTrustStore,
) -> Result<WorkspaceDto, WorkspaceCommandError> {
    let workspaces_root = documents_dir.join(WORKSPACES_FOLDER_NAME);
    let (root_path, name) = next_available_workspace(&workspaces_root)?;

    let store = WorkspaceStore::new(root_path.clone());
    let workspace =
        Workspace::new(input.id, name).map_err(|error| WorkspaceCommandError::Invalid {
            message: error.to_string(),
        })?;

    store.save(&workspace).map_err(storage_error)?;
    record_recent(
        recent_store,
        root_path.clone(),
        workspace.name().to_string(),
    )?;
    // A new, empty workspace only holds what this person writes (spec 0162).
    if let Err(error) = script_trust.trust_if_undecided(&root_path) {
        log::warn!(target: "alcy::workspace", "new workspace not marked as trusted: {error}");
    }

    Ok(workspace_to_dto(
        &workspace,
        root_path.to_string_lossy().to_string(),
    ))
}

#[tauri::command]
pub async fn open_workspace(
    input: OpenWorkspaceInput,
    recent_store: tauri::State<'_, RecentWorkspacesStore>,
    usage: tauri::State<'_, alcy_app::UsageHub>,
) -> Result<WorkspaceDto, WorkspaceCommandError> {
    let recent_store = RecentWorkspacesStore::clone(&recent_store);
    let result = run_blocking(move || open_workspace_inner(input, &recent_store)).await;
    if result.is_ok() {
        usage.record(alcy_app::UsageEvent::WorkspaceOpened {
            kind: alcy_app::WorkspaceOpenKind::Opened,
        });
    }
    crate::logging::logged("alcy::workspace", "abrir workspace", result)
}

fn open_workspace_inner(
    input: OpenWorkspaceInput,
    recent_store: &RecentWorkspacesStore,
) -> Result<WorkspaceDto, WorkspaceCommandError> {
    let root_path = PathBuf::from(&input.root_path);
    let store = WorkspaceStore::new(root_path.clone());

    let mut workspace = store.load().map_err(|error| match error {
        StorageError::NotFound(message) => WorkspaceCommandError::NotAWorkspace { message },
        other => storage_error(other),
    })?;

    if let Some(alias) = recent_store.name_of(&root_path).map_err(storage_error)? {
        let _ = workspace.rename(&alias);
    }

    record_recent(recent_store, root_path, workspace.name().to_string())?;

    Ok(workspace_to_dto(&workspace, input.root_path))
}

#[tauri::command]
pub async fn rename_workspace(
    input: RenameWorkspaceInput,
    recent_store: tauri::State<'_, RecentWorkspacesStore>,
) -> Result<WorkspaceDto, WorkspaceCommandError> {
    let recent_store = RecentWorkspacesStore::clone(&recent_store);
    let result = run_blocking(move || rename_workspace_inner(input, &recent_store)).await;
    crate::logging::logged("alcy::workspace", "renomear workspace", result)
}

/// Changes only the local alias in recent workspaces without modifying
/// `alcy-workspace.json`, so renaming an alias never dirties version control.
fn rename_workspace_inner(
    input: RenameWorkspaceInput,
    recent_store: &RecentWorkspacesStore,
) -> Result<WorkspaceDto, WorkspaceCommandError> {
    let root_path = PathBuf::from(&input.root_path);
    let store = WorkspaceStore::new(root_path.clone());

    let mut workspace = store.load().map_err(|error| match error {
        StorageError::NotFound(message) => WorkspaceCommandError::NotAWorkspace { message },
        other => storage_error(other),
    })?;
    workspace
        .rename(&input.name)
        .map_err(|error| WorkspaceCommandError::Invalid {
            message: error.to_string(),
        })?;

    recent_store
        .rename(&root_path, workspace.name())
        .map_err(storage_error)?;

    Ok(workspace_to_dto(&workspace, input.root_path))
}

/// Renames the workspace folder on disk, which changes its root path. Git
/// operations on the workspace finish first, and anything still running is
/// refused: it would write to the old path when it ends and bring that folder
/// back.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn rename_workspace_folder(
    input: RenameWorkspaceFolderInput,
    recent_store: tauri::State<'_, RecentWorkspacesStore>,
    agent_paths: tauri::State<'_, AgentPaths>,
    coordinator: tauri::State<'_, WorkspaceOperationCoordinator>,
    executions: tauri::State<'_, ExecutionRegistry>,
    flows: tauri::State<'_, FlowExecutionRegistry>,
    agents: tauri::State<'_, AgentRuns>,
    script_trust: tauri::State<'_, ScriptTrustStore>,
) -> Result<WorkspaceDto, WorkspaceCommandError> {
    let recent_store = RecentWorkspacesStore::clone(&recent_store);
    let script_trust = ScriptTrustStore::clone(&script_trust);
    let sessions = AgentSessionStore::new(agent_paths.sessions.clone());
    let root_path = PathBuf::from(&input.root_path);
    let _workspace_guard = coordinator.write(&root_path).await;

    let result = if executions.has_active() || flows.has_active() || agents.has_active() {
        Err(WorkspaceCommandError::WorkspaceBusy {
            message: input.root_path,
        })
    } else {
        run_blocking(move || {
            rename_workspace_folder_inner(input, &recent_store, &sessions, &script_trust)
        })
        .await
    };
    crate::logging::logged("alcy::workspace", "renomear pasta do workspace", result)
}

fn rename_workspace_folder_inner(
    input: RenameWorkspaceFolderInput,
    recent_store: &RecentWorkspacesStore,
    sessions: &AgentSessionStore,
    script_trust: &ScriptTrustStore,
) -> Result<WorkspaceDto, WorkspaceCommandError> {
    let old_root = PathBuf::from(&input.root_path);
    let mut workspace =
        WorkspaceStore::new(old_root.clone())
            .load()
            .map_err(|error| match error {
                StorageError::NotFound(message) => WorkspaceCommandError::NotAWorkspace { message },
                other => storage_error(other),
            })?;
    if let Some(alias) = recent_store.name_of(&old_root).map_err(storage_error)? {
        let _ = workspace.rename(&alias);
    }

    let invalid_name = || WorkspaceCommandError::InvalidFolderName {
        message: input.folder_name.clone(),
    };
    let folder_name =
        validate_workspace_folder_name(&input.folder_name).map_err(|_| invalid_name())?;
    let new_root = old_root
        .parent()
        .ok_or_else(invalid_name)?
        .join(folder_name);

    if new_root == old_root {
        return Ok(workspace_to_dto(&workspace, input.root_path));
    }
    if is_taken_by_another_folder(&old_root, &new_root) {
        return Err(WorkspaceCommandError::FolderExists {
            message: folder_name.to_string(),
        });
    }

    // The decision is keyed by the folder's canonical path, read while the
    // folder still exists at the old one.
    let trust = script_trust.workspace(&old_root);
    std::fs::rename(&old_root, &new_root).map_err(folder_rename_error)?;

    // The list is what reopens the workspace, so a failure here undoes the move.
    if let Err(error) = recent_store.relocate(&old_root, &new_root) {
        let _ = std::fs::rename(&new_root, &old_root);
        return Err(storage_error(error));
    }

    // A rename made in the app keeps this person's decision about its scripts
    // (spec 0162). The folder has moved by now: a failure does not undo it.
    let carried = script_trust
        .set_decision(&old_root, alcy_domain::WorkspaceScriptTrust::Undecided)
        .and_then(|()| script_trust.set_decision(&new_root, trust));
    if let Err(error) = carried {
        log::warn!(target: "alcy::workspace", "script trust did not follow the folder: {error}");
    }

    let new_root = new_root.to_string_lossy().to_string();
    // The folder has moved by now: losing the link to old chats does not undo it.
    if let Err(error) = sessions.relocate_workspace(&input.root_path, &new_root) {
        log::warn!(target: "alcy::workspace", "agent chats did not follow the folder: {error}");
    }

    Ok(workspace_to_dto(&workspace, new_root))
}

/// `std::fs::rename` silently replaces an empty folder on Unix, so the
/// destination is checked first. On a case-insensitive filesystem a change of
/// case alone finds the workspace's own folder, which is not a conflict.
fn is_taken_by_another_folder(old_root: &std::path::Path, new_root: &std::path::Path) -> bool {
    if std::fs::symlink_metadata(new_root).is_err() {
        return false;
    }
    match (old_root.canonicalize(), new_root.canonicalize()) {
        (Ok(old), Ok(new)) => old != new,
        _ => true,
    }
}

/// Windows refuses to rename a folder while any program has a file open in it.
fn folder_rename_error(error: std::io::Error) -> WorkspaceCommandError {
    const ERROR_SHARING_VIOLATION: i32 = 32;
    let in_use = matches!(
        error.kind(),
        std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::ResourceBusy
    ) || (cfg!(windows) && error.raw_os_error() == Some(ERROR_SHARING_VIOLATION));

    if in_use {
        WorkspaceCommandError::FolderInUse {
            message: error.to_string(),
        }
    } else {
        WorkspaceCommandError::Storage {
            message: error.to_string(),
        }
    }
}

/// Opens the workspace folder in the system file manager. Limited to folders
/// on the list of recent workspaces, so the interface cannot use it to launch
/// an arbitrary path.
#[tauri::command]
pub async fn open_workspace_folder(
    input: OpenWorkspaceFolderInput,
    app: tauri::AppHandle,
    recent_store: tauri::State<'_, RecentWorkspacesStore>,
) -> Result<(), WorkspaceCommandError> {
    let recent_store = RecentWorkspacesStore::clone(&recent_store);
    let result = run_blocking(move || {
        let root_path = known_workspace_folder(&input.root_path, &recent_store)?;
        app.opener()
            .open_path(root_path.to_string_lossy(), None::<&str>)
            .map_err(|error| WorkspaceCommandError::Storage {
                message: error.to_string(),
            })
    })
    .await;
    crate::logging::logged("alcy::workspace", "abrir pasta do workspace", result)
}

fn known_workspace_folder(
    root_path: &str,
    recent_store: &RecentWorkspacesStore,
) -> Result<PathBuf, WorkspaceCommandError> {
    let path = PathBuf::from(root_path);
    let is_recent = recent_store
        .load()
        .map_err(storage_error)?
        .iter()
        .any(|entry| entry.root_path == path);

    if is_recent && path.is_dir() {
        Ok(path)
    } else {
        Err(WorkspaceCommandError::NotAWorkspace {
            message: root_path.to_string(),
        })
    }
}

/// Apagar a pasta (`remove_dir_all`) pode levar segundos num workspace com
/// muitos arquivos de histórico: roda fora da thread principal.
#[tauri::command]
pub async fn remove_workspace(
    input: RemoveWorkspaceInput,
    recent_store: tauri::State<'_, RecentWorkspacesStore>,
    git: tauri::State<'_, LocalGitProvider>,
) -> Result<Vec<RecentWorkspaceDto>, WorkspaceCommandError> {
    let recent_store = RecentWorkspacesStore::clone(&recent_store);
    let result = match current_identity(&git, input.delete_files) {
        Ok(identity) => {
            run_blocking(move || remove_workspace_inner(input, identity, &recent_store)).await
        }
        Err(error) => Err(error),
    };
    crate::logging::logged("alcy::workspace", "remover workspace", result)
}

/// The git user, read only when deleting files needs it: taking a workspace
/// off the list must keep working whatever state that setting is in.
fn current_identity(
    git: &LocalGitProvider,
    needed: bool,
) -> Result<Option<GitIdentity>, WorkspaceCommandError> {
    if !needed {
        return Ok(None);
    }
    git.resolved_identity().map_err(storage_error)
}

fn file_deletion_of(
    root_path: &std::path::Path,
    identity: Option<&GitIdentity>,
) -> Result<FileDeletion, WorkspaceCommandError> {
    file_deletion(root_path, identity).map_err(|error| WorkspaceCommandError::Storage {
        message: error.to_string(),
    })
}

/// What removing this workspace can do for the current git user, asked when
/// the confirmation opens (the walk to the first commit stays out of the list
/// of recent workspaces).
#[tauri::command]
pub async fn get_workspace_removal_options(
    input: WorkspaceRemovalOptionsInput,
    git: tauri::State<'_, LocalGitProvider>,
) -> Result<WorkspaceRemovalOptionsDto, WorkspaceCommandError> {
    let result = match current_identity(&git, true) {
        Ok(identity) => {
            run_blocking(move || {
                let root_path = PathBuf::from(input.root_path);
                Ok(match file_deletion_of(&root_path, identity.as_ref())? {
                    FileDeletion::Allowed => WorkspaceRemovalOptionsDto {
                        can_delete_files: true,
                        owner_name: None,
                    },
                    FileDeletion::OwnerOnly(owner) => WorkspaceRemovalOptionsDto {
                        can_delete_files: false,
                        owner_name: Some(owner.name),
                    },
                })
            })
            .await
        }
        Err(error) => Err(error),
    };
    crate::logging::logged("alcy::workspace", "ler opções de remoção", result)
}

fn remove_workspace_inner(
    input: RemoveWorkspaceInput,
    identity: Option<GitIdentity>,
    recent_store: &RecentWorkspacesStore,
) -> Result<Vec<RecentWorkspaceDto>, WorkspaceCommandError> {
    let root_path = PathBuf::from(&input.root_path);

    if input.delete_files {
        // Só apaga a pasta se ela de fato for um workspace Alcy — evita
        // apagar por engano um diretório arbitrário que o front-end
        // tenha nos recentes por engano.
        WorkspaceStore::new(root_path.clone())
            .load()
            .map_err(|error| match error {
                StorageError::NotFound(message) => WorkspaceCommandError::NotAWorkspace { message },
                other => storage_error(other),
            })?;

        if let FileDeletion::OwnerOnly(owner) = file_deletion_of(&root_path, identity.as_ref())? {
            return Err(WorkspaceCommandError::NotOwner {
                message: owner.name,
            });
        }

        std::fs::remove_dir_all(&root_path).map_err(|error| WorkspaceCommandError::Storage {
            message: error.to_string(),
        })?;
    }

    let entries = recent_store.remove(&root_path).map_err(storage_error)?;

    Ok(entries.into_iter().map(recent_dto).collect())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileStampsInput {
    pub root_path: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileStampDto {
    pub name: String,
    pub stamp: String,
}

/// Size and modification time of the shared workspace files, so the interface
/// notices what a sync tool delivered without reading any of them.
#[tauri::command]
pub async fn get_workspace_file_stamps(
    input: WorkspaceFileStampsInput,
) -> Result<Vec<WorkspaceFileStampDto>, WorkspaceCommandError> {
    run_blocking(move || workspace_file_stamps(PathBuf::from(input.root_path))).await
}

fn workspace_file_stamps(
    root_path: PathBuf,
) -> Result<Vec<WorkspaceFileStampDto>, WorkspaceCommandError> {
    let files = DiskWorkspaceFiles::new(root_path);
    let mut stamps = Vec::new();
    for name in WorkspaceLink::new(true).tracked_files() {
        let stamp = files
            .stamp(name)
            .map_err(|message| WorkspaceCommandError::Storage { message })?;
        if let Some(stamp) = stamp {
            stamps.push(WorkspaceFileStampDto {
                name: name.to_string(),
                stamp,
            });
        }
    }
    Ok(stamps)
}

#[tauri::command]
pub async fn list_recent_workspaces(
    recent_store: tauri::State<'_, RecentWorkspacesStore>,
) -> Result<Vec<RecentWorkspaceDto>, WorkspaceCommandError> {
    let recent_store = RecentWorkspacesStore::clone(&recent_store);
    let result = run_blocking(move || list_recent_workspaces_inner(&recent_store)).await;
    crate::logging::logged("alcy::workspace", "listar workspaces recentes", result)
}

fn list_recent_workspaces_inner(
    recent_store: &RecentWorkspacesStore,
) -> Result<Vec<RecentWorkspaceDto>, WorkspaceCommandError> {
    recent_store
        .load()
        .map(|entries| entries.into_iter().map(recent_dto).collect())
        .map_err(storage_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let count = COUNTER.fetch_add(1, Ordering::SeqCst);
        std::env::temp_dir().join(format!("alcy-workspaces-cmd-test-{label}-{nanos}-{count}"))
    }

    fn test_trust() -> ScriptTrustStore {
        ScriptTrustStore::new(temp_dir("trust").join("script-trust.json"))
    }

    fn temp_recent_store() -> (RecentWorkspacesStore, PathBuf) {
        let path = temp_dir("recent").join("recent-workspaces.json");
        (RecentWorkspacesStore::new(path.clone()), path)
    }

    #[test]
    fn creates_a_workspace_in_the_default_location_with_the_default_name() {
        let documents_dir = temp_dir("documents");
        let (recent_store, recent_path) = temp_recent_store();

        let dto = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();

        assert_eq!(dto.id, "workspace-1");
        assert_eq!(dto.name, "Workspace");
        assert_eq!(
            dto.root_path,
            documents_dir
                .join("Alcy Workspaces")
                .join("Workspace")
                .to_string_lossy()
        );

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
    }

    #[test]
    fn increments_the_name_when_the_default_is_already_taken() {
        let documents_dir = temp_dir("documents-taken");
        let (recent_store, recent_path) = temp_recent_store();
        let input = || CreateWorkspaceInput {
            id: "workspace".to_string(),
        };

        create_workspace_inner(input(), documents_dir.clone(), &recent_store, &test_trust())
            .unwrap();
        let second =
            create_workspace_inner(input(), documents_dir.clone(), &recent_store, &test_trust())
                .unwrap();

        assert_eq!(second.name, "Workspace 2");

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
    }

    #[test]
    fn opens_a_workspace_created_before() {
        let documents_dir = temp_dir("open-documents");
        let (recent_store, recent_path) = temp_recent_store();

        let created = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();

        let dto = open_workspace_inner(
            OpenWorkspaceInput {
                root_path: created.root_path.clone(),
            },
            &recent_store,
        )
        .unwrap();

        assert_eq!(dto.id, "workspace-1");

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
    }

    #[test]
    fn open_fails_with_not_a_workspace_when_the_folder_has_no_manifest() {
        let root = temp_dir("open-missing");
        let (recent_store, recent_path) = temp_recent_store();

        let error = open_workspace_inner(
            OpenWorkspaceInput {
                root_path: root.to_string_lossy().to_string(),
            },
            &recent_store,
        )
        .unwrap_err();

        assert!(matches!(error, WorkspaceCommandError::NotAWorkspace { .. }));

        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
    }

    #[test]
    fn create_and_open_record_recent_workspaces() {
        let documents_dir = temp_dir("recent-documents");
        let (recent_store, recent_path) = temp_recent_store();

        let workspace_a = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-a".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();
        create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-b".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();
        open_workspace_inner(
            OpenWorkspaceInput {
                root_path: workspace_a.root_path.clone(),
            },
            &recent_store,
        )
        .unwrap();

        let recents = list_recent_workspaces_inner(&recent_store);

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();

        let recents = recents.unwrap();
        assert_eq!(recents.len(), 2);
        assert_eq!(recents[0].root_path, workspace_a.root_path);
        assert_eq!(recents[1].name, "Workspace 2");
    }

    #[test]
    fn marks_as_linked_only_the_recent_workspaces_that_have_a_git_link() {
        use alcy_domain::WorkspaceLink;

        let documents_dir = temp_dir("recent-linked-documents");
        let (recent_store, recent_path) = temp_recent_store();

        let linked = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-linked".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();
        let unlinked = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-unlinked".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();

        let link = WorkspaceLink::new(false);
        WorkspaceLinkStore::new(PathBuf::from(&linked.root_path))
            .save(&link)
            .unwrap();

        let recents = list_recent_workspaces_inner(&recent_store);

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();

        let recents = recents.unwrap();
        let linked_entry = recents
            .iter()
            .find(|entry| entry.root_path == linked.root_path)
            .unwrap();
        let unlinked_entry = recents
            .iter()
            .find(|entry| entry.root_path == unlinked.root_path)
            .unwrap();
        assert!(linked_entry.linked);
        assert!(!unlinked_entry.linked);
    }

    #[test]
    fn rename_updates_the_local_recent_entry_without_modifying_the_manifest() {
        let documents_dir = temp_dir("rename-documents");
        let (recent_store, recent_path) = temp_recent_store();

        let created = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();

        let renamed = rename_workspace_inner(
            RenameWorkspaceInput {
                root_path: created.root_path.clone(),
                name: "  Payments API ".to_string(),
            },
            &recent_store,
        );
        let manifest_on_disk = WorkspaceStore::new(PathBuf::from(&created.root_path)).load();
        let reopened = open_workspace_inner(
            OpenWorkspaceInput {
                root_path: created.root_path.clone(),
            },
            &recent_store,
        );
        let recents = list_recent_workspaces_inner(&recent_store);

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();

        let renamed = renamed.unwrap();
        assert_eq!(renamed.id, "workspace-1");
        assert_eq!(renamed.name, "Payments API");
        assert_eq!(renamed.root_path, created.root_path);
        // The versioned manifest file on disk remains untouched.
        assert_eq!(manifest_on_disk.unwrap().name(), "Workspace");
        // Reopening the workspace preserves the local alias from recent_store.
        assert_eq!(reopened.unwrap().name, "Payments API");
        assert_eq!(recents.unwrap()[0].name, "Payments API");
    }

    #[test]
    fn rename_rejects_an_empty_name_without_touching_the_manifest() {
        let documents_dir = temp_dir("rename-empty-documents");
        let (recent_store, recent_path) = temp_recent_store();

        let created = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();

        let error = rename_workspace_inner(
            RenameWorkspaceInput {
                root_path: created.root_path.clone(),
                name: "   ".to_string(),
            },
            &recent_store,
        );
        let reopened = WorkspaceStore::new(PathBuf::from(&created.root_path)).load();

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();

        assert!(matches!(error, Err(WorkspaceCommandError::Invalid { .. })));
        assert_eq!(reopened.unwrap().name(), "Workspace");
    }

    #[test]
    fn rename_fails_with_not_a_workspace_when_the_folder_has_no_manifest() {
        let root = temp_dir("rename-missing");
        let (recent_store, recent_path) = temp_recent_store();

        let error = rename_workspace_inner(
            RenameWorkspaceInput {
                root_path: root.to_string_lossy().to_string(),
                name: "Other".to_string(),
            },
            &recent_store,
        )
        .unwrap_err();

        assert!(matches!(error, WorkspaceCommandError::NotAWorkspace { .. }));
        assert!(!root.exists());

        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
    }

    fn temp_sessions() -> (AgentSessionStore, PathBuf) {
        let root = temp_dir("agent-sessions");
        (AgentSessionStore::new(root.clone()), root)
    }

    fn folder_input(root_path: &str, folder_name: &str) -> RenameWorkspaceFolderInput {
        RenameWorkspaceFolderInput {
            root_path: root_path.to_string(),
            folder_name: folder_name.to_string(),
        }
    }

    #[test]
    fn renaming_the_folder_moves_it_and_keeps_the_alias_and_the_list_position() {
        let documents_dir = temp_dir("folder-documents");
        let (recent_store, recent_path) = temp_recent_store();
        let (sessions, sessions_root) = temp_sessions();
        let input = || CreateWorkspaceInput {
            id: "workspace-1".to_string(),
        };
        let first =
            create_workspace_inner(input(), documents_dir.clone(), &recent_store, &test_trust())
                .unwrap();
        create_workspace_inner(input(), documents_dir.clone(), &recent_store, &test_trust())
            .unwrap();

        let renamed = rename_workspace_folder_inner(
            folder_input(&first.root_path, "  payments  "),
            &recent_store,
            &sessions,
            &test_trust(),
        );
        let recents = list_recent_workspaces_inner(&recent_store);
        let old_exists = PathBuf::from(&first.root_path).exists();
        let new_root = PathBuf::from(&first.root_path)
            .parent()
            .unwrap()
            .join("payments");
        let reopened = WorkspaceStore::new(new_root.clone()).load();

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
        fs::remove_dir_all(&sessions_root).ok();

        let renamed = renamed.unwrap();
        assert_eq!(renamed.name, "Workspace");
        assert_eq!(renamed.root_path, new_root.to_string_lossy());
        assert!(!old_exists);
        assert_eq!(reopened.unwrap().name(), "Workspace");
        assert_eq!(recents.unwrap()[1].root_path, renamed.root_path);
    }

    #[test]
    fn renaming_the_folder_never_replaces_another_folder() {
        let documents_dir = temp_dir("folder-taken-documents");
        let (recent_store, recent_path) = temp_recent_store();
        let (sessions, sessions_root) = temp_sessions();
        let created = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();
        let taken = PathBuf::from(&created.root_path)
            .parent()
            .unwrap()
            .join("taken");
        fs::create_dir_all(&taken).unwrap();

        let error = rename_workspace_folder_inner(
            folder_input(&created.root_path, "taken"),
            &recent_store,
            &sessions,
            &test_trust(),
        );
        let still_there = PathBuf::from(&created.root_path).exists();

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
        fs::remove_dir_all(&sessions_root).ok();

        assert!(matches!(
            error,
            Err(WorkspaceCommandError::FolderExists { .. })
        ));
        assert!(still_there);
    }

    #[test]
    fn a_new_workspace_trusts_its_scripts_and_a_folder_rename_keeps_the_decision() {
        let documents_dir = temp_dir("folder-trust-documents");
        let (recent_store, recent_path) = temp_recent_store();
        let (sessions, sessions_root) = temp_sessions();
        let trust = test_trust();
        let created = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &trust,
        )
        .unwrap();
        let created_trust = trust.workspace(std::path::Path::new(&created.root_path));

        let renamed = rename_workspace_folder_inner(
            folder_input(&created.root_path, "payments"),
            &recent_store,
            &sessions,
            &trust,
        )
        .unwrap();
        let renamed_trust = trust.workspace(std::path::Path::new(&renamed.root_path));
        // Another folder later created at the old path is not trusted.
        fs::create_dir_all(&created.root_path).unwrap();
        let old_path_trust = trust.workspace(std::path::Path::new(&created.root_path));

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
        fs::remove_dir_all(&sessions_root).ok();

        assert_eq!(created_trust, alcy_domain::WorkspaceScriptTrust::Trusted);
        assert_eq!(renamed_trust, alcy_domain::WorkspaceScriptTrust::Trusted);
        assert_eq!(old_path_trust, alcy_domain::WorkspaceScriptTrust::Undecided);
    }

    #[test]
    fn renaming_the_folder_to_its_current_name_changes_nothing() {
        let documents_dir = temp_dir("folder-same-documents");
        let (recent_store, recent_path) = temp_recent_store();
        let (sessions, sessions_root) = temp_sessions();
        let created = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();

        let renamed = rename_workspace_folder_inner(
            folder_input(&created.root_path, "Workspace"),
            &recent_store,
            &sessions,
            &test_trust(),
        );
        let still_there = PathBuf::from(&created.root_path).exists();

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
        fs::remove_dir_all(&sessions_root).ok();

        assert_eq!(renamed.unwrap().root_path, created.root_path);
        assert!(still_there);
    }

    #[test]
    fn renaming_the_folder_refuses_a_name_that_leaves_the_parent_folder() {
        let documents_dir = temp_dir("folder-invalid-documents");
        let (recent_store, recent_path) = temp_recent_store();
        let (sessions, sessions_root) = temp_sessions();
        let created = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();

        let error = rename_workspace_folder_inner(
            folder_input(&created.root_path, "../escaped"),
            &recent_store,
            &sessions,
            &test_trust(),
        );
        let still_there = PathBuf::from(&created.root_path).exists();

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
        fs::remove_dir_all(&sessions_root).ok();

        assert!(matches!(
            error,
            Err(WorkspaceCommandError::InvalidFolderName { .. })
        ));
        assert!(still_there);
    }

    #[test]
    fn renaming_the_folder_fails_when_it_is_not_a_workspace() {
        let root = temp_dir("folder-not-a-workspace");
        let (recent_store, recent_path) = temp_recent_store();
        let (sessions, sessions_root) = temp_sessions();
        fs::create_dir_all(&root).unwrap();

        let error = rename_workspace_folder_inner(
            folder_input(&root.to_string_lossy(), "other"),
            &recent_store,
            &sessions,
            &test_trust(),
        );

        assert!(matches!(
            error,
            Err(WorkspaceCommandError::NotAWorkspace { .. })
        ));
        assert!(root.exists());

        fs::remove_dir_all(&root).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
        fs::remove_dir_all(&sessions_root).ok();
    }

    #[test]
    fn only_a_recent_workspace_folder_that_exists_can_be_opened() {
        let documents_dir = temp_dir("open-folder-documents");
        let (recent_store, recent_path) = temp_recent_store();
        let created = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();
        let unknown = documents_dir.to_string_lossy().to_string();

        let allowed = known_workspace_folder(&created.root_path, &recent_store);
        let refused = known_workspace_folder(&unknown, &recent_store);
        fs::remove_dir_all(&documents_dir).ok();
        let missing = known_workspace_folder(&created.root_path, &recent_store);
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();

        assert_eq!(allowed, Ok(PathBuf::from(&created.root_path)));
        assert!(matches!(
            refused,
            Err(WorkspaceCommandError::NotAWorkspace { .. })
        ));
        assert!(matches!(
            missing,
            Err(WorkspaceCommandError::NotAWorkspace { .. })
        ));
    }

    #[test]
    fn remove_without_delete_files_forgets_the_entry_but_keeps_the_folder() {
        let documents_dir = temp_dir("remove-keep-documents");
        let (recent_store, recent_path) = temp_recent_store();

        let created = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();

        let recents = remove_workspace_inner(
            RemoveWorkspaceInput {
                root_path: created.root_path.clone(),
                delete_files: false,
            },
            None,
            &recent_store,
        )
        .unwrap();

        assert!(recents.is_empty());
        assert!(PathBuf::from(&created.root_path).exists());

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
    }

    #[test]
    fn remove_with_delete_files_forgets_the_entry_and_deletes_the_folder() {
        let documents_dir = temp_dir("remove-delete-documents");
        let (recent_store, recent_path) = temp_recent_store();

        let created = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();

        let recents = remove_workspace_inner(
            RemoveWorkspaceInput {
                root_path: created.root_path.clone(),
                delete_files: true,
            },
            None,
            &recent_store,
        )
        .unwrap();

        assert!(recents.is_empty());
        assert!(!PathBuf::from(&created.root_path).exists());

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
    }

    #[test]
    fn remove_with_delete_files_fails_when_the_folder_is_not_a_workspace() {
        let root = temp_dir("remove-not-a-workspace");
        let (recent_store, recent_path) = temp_recent_store();
        fs::create_dir_all(&root).unwrap();

        let error = remove_workspace_inner(
            RemoveWorkspaceInput {
                root_path: root.to_string_lossy().to_string(),
                delete_files: true,
            },
            None,
            &recent_store,
        )
        .unwrap_err();

        assert!(matches!(error, WorkspaceCommandError::NotAWorkspace { .. }));
        assert!(root.exists());

        fs::remove_dir_all(&root).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();
    }

    /// A repository in `root` whose first commit is by Ana.
    fn commit_as_ana(root: &std::path::Path) {
        let link = alcy_domain::WorkspaceLink::new(false);
        alcy_git::init_workspace(root, "main", &link.tracked_files()).unwrap();
        let files = alcy_storage::DiskWorkspaceFiles::new(root.to_path_buf());
        let remote = alcy_git::WorkspaceRemote::new(
            root.to_path_buf(),
            Some(GitIdentity::new("Ana", "ana@example.com").unwrap()),
            alcy_git::BlobHashCache::default(),
        );
        tauri::async_runtime::block_on(async {
            let status = alcy_app::version_status(&files, &remote, &link)
                .await
                .unwrap();
            alcy_app::push_changes(&files, &remote, &status.link, "Initial")
                .await
                .unwrap();
        });
    }

    #[test]
    fn only_the_repository_owner_deletes_the_files() {
        let documents_dir = temp_dir("remove-owner-documents");
        let (recent_store, recent_path) = temp_recent_store();
        let created = create_workspace_inner(
            CreateWorkspaceInput {
                id: "workspace-1".to_string(),
            },
            documents_dir.clone(),
            &recent_store,
            &test_trust(),
        )
        .unwrap();
        let root = PathBuf::from(&created.root_path);
        commit_as_ana(&root);
        let input = || RemoveWorkspaceInput {
            root_path: created.root_path.clone(),
            delete_files: true,
        };

        let refused = remove_workspace_inner(
            input(),
            Some(GitIdentity::new("Bia", "bia@example.com").unwrap()),
            &recent_store,
        );
        let kept_on_disk = root.exists();
        let kept_on_list = list_recent_workspaces_inner(&recent_store).unwrap().len();

        let allowed = remove_workspace_inner(
            input(),
            Some(GitIdentity::new("Ana", "ANA@example.com").unwrap()),
            &recent_store,
        );
        let deleted = !root.exists();

        fs::remove_dir_all(&documents_dir).ok();
        fs::remove_dir_all(recent_path.parent().unwrap()).ok();

        assert_eq!(
            refused,
            Err(WorkspaceCommandError::NotOwner {
                message: "Ana".to_string()
            })
        );
        assert!(kept_on_disk);
        assert_eq!(kept_on_list, 1);
        assert_eq!(allowed, Ok(Vec::new()));
        assert!(deleted);
    }
}
