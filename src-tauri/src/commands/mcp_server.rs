//! Local MCP server for external agents (ADR 0083). The listener and the
//! protocol live in `alcy-mcp`; here are its settings, its token and the
//! bridge that runs each call in the window, like the chat's `UiToolBridge`:
//! the call goes to the workbench over a channel it attached and waits for
//! `submit_agent_tool_result`. Approval and masking happen there.

use std::future::Future;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};

use alcy_app::{AgentToolHost, ToolCall, ToolOutcome, mcp_server_token, rotate_mcp_server_token};
use alcy_domain::McpServerSettings;
use alcy_mcp::{McpServerHandle, ServerIdentity, start_mcp_server};
use alcy_platform::KeyringCredentialStore;
use alcy_storage::McpServerSettingsStore;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use super::agent::{AgentCommandError, AgentRuns, ToolClassDto};

const LOG_TARGET: &str = "alcy::mcp";

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum McpEventDto {
    ToolCallRequested {
        wait_id: String,
        call_id: String,
        name: String,
        input: Value,
        class: ToolClassDto,
    },
    /// The agent left or the call timed out before the window answered.
    ToolCallCancelled {
        wait_id: String,
    },
    StatusChanged {
        status: McpServerStatusDto,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatusDto {
    pub enabled: bool,
    pub port: u16,
    pub running: bool,
    /// Why an enabled server is not running (port in use, keyring…).
    pub error: Option<String>,
    pub url: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMcpServerSettingsInput {
    pub enabled: bool,
    pub port: u16,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConnectionDto {
    pub url: String,
    pub token: String,
}

fn url_for(port: u16) -> String {
    format!("http://127.0.0.1:{port}{}", alcy_mcp::MCP_PATH)
}

/// Runs external agents' calls in the window that attached its channel.
pub struct McpUiBridge {
    app: AppHandle,
    channel: Mutex<Option<Channel<McpEventDto>>>,
}

impl McpUiBridge {
    fn send(&self, event: McpEventDto) {
        if let Some(channel) = lock(&self.channel).as_ref() {
            let _ = channel.send(event);
        }
    }
}

/// Removes the wait however the call ends; a wait still open when the
/// agent leaves or the call times out is reported so the card stops waiting.
struct McpWaitGuard<'a> {
    runs: &'a AgentRuns,
    channel: Option<Channel<McpEventDto>>,
    wait_id: String,
}

impl Drop for McpWaitGuard<'_> {
    fn drop(&mut self) {
        if self.runs.forget_tool_wait(&self.wait_id)
            && let Some(channel) = &self.channel
        {
            let _ = channel.send(McpEventDto::ToolCallCancelled {
                wait_id: self.wait_id.clone(),
            });
        }
    }
}

impl AgentToolHost for McpUiBridge {
    fn call(&self, call: &ToolCall<'_>) -> impl Future<Output = ToolOutcome> + Send {
        let runs = self.app.state::<AgentRuns>().inner();
        let (wait_id, receiver) = runs.wait_for_tool_result("mcp");
        let channel = lock(&self.channel).clone();
        let sent = channel.as_ref().is_some_and(|channel| {
            channel
                .send(McpEventDto::ToolCallRequested {
                    wait_id: wait_id.clone(),
                    call_id: call.id.into(),
                    name: call.name.into(),
                    input: call.input.clone(),
                    class: call.class.into(),
                })
                .is_ok()
        });
        let guard = McpWaitGuard {
            runs,
            channel,
            wait_id,
        };
        async move {
            let _guard = guard;
            if !sent {
                return ToolOutcome::error(
                    "No workspace is open in Alcy. Ask the user to open one and try again.",
                );
            }
            receiver
                .await
                .unwrap_or_else(|_| ToolOutcome::error("Alcy did not answer the tool call."))
        }
    }
}

pub struct McpServerState {
    store: McpServerSettingsStore,
    bridge: Arc<McpUiBridge>,
    identity: Arc<ServerIdentity>,
    /// Starts and stops one at a time.
    running: tokio::sync::Mutex<Option<McpServerHandle>>,
    status: Mutex<McpServerStatusDto>,
}

impl McpServerState {
    pub fn new(path: PathBuf, app: AppHandle) -> Self {
        let version = app.package_info().version.to_string();
        let settings = McpServerSettings::default();
        Self {
            store: McpServerSettingsStore::new(path),
            bridge: Arc::new(McpUiBridge {
                app,
                channel: Mutex::new(None),
            }),
            identity: Arc::new(ServerIdentity::new(version)),
            running: tokio::sync::Mutex::new(None),
            status: Mutex::new(McpServerStatusDto {
                enabled: settings.enabled,
                port: settings.port,
                running: false,
                error: None,
                url: url_for(settings.port),
            }),
        }
    }

    fn status(&self) -> McpServerStatusDto {
        lock(&self.status).clone()
    }

    /// Stops the running server and starts it again as `settings` say.
    async fn apply(
        &self,
        settings: McpServerSettings,
        credentials: &KeyringCredentialStore,
    ) -> McpServerStatusDto {
        let mut running = self.running.lock().await;
        if let Some(handle) = running.take() {
            handle.shutdown().await;
        }
        let mut error = None;
        if settings.enabled {
            let started = match token(credentials) {
                Ok(token) => start_mcp_server(
                    settings.port,
                    token,
                    Arc::clone(&self.bridge),
                    Arc::clone(&self.identity),
                )
                .await
                .map_err(|error| error.to_string()),
                Err(error) => Err(error),
            };
            match started {
                Ok(handle) => *running = Some(handle),
                Err(message) => {
                    log::warn!(target: LOG_TARGET, "MCP server did not start ({message})");
                    error = Some(message);
                }
            }
        }
        let status = McpServerStatusDto {
            enabled: settings.enabled,
            port: settings.port,
            running: running.is_some(),
            error,
            url: url_for(settings.port),
        };
        *lock(&self.status) = status.clone();
        self.bridge.send(McpEventDto::StatusChanged {
            status: status.clone(),
        });
        status
    }

    fn load(&self) -> Result<McpServerSettings, AgentCommandError> {
        Ok(self.store.load()?)
    }
}

fn token(credentials: &KeyringCredentialStore) -> Result<String, String> {
    mcp_server_token(credentials).map_err(|error| error.to_string())
}

/// Starts the server at launch when the user left it on.
pub async fn start_on_launch(app: AppHandle) {
    let state = app.state::<McpServerState>();
    let credentials = app.state::<KeyringCredentialStore>();
    match state.load() {
        Ok(settings) if settings.enabled => {
            state.apply(settings, &credentials).await;
        }
        Ok(settings) => {
            *lock(&state.status) = McpServerStatusDto {
                enabled: false,
                port: settings.port,
                running: false,
                error: None,
                url: url_for(settings.port),
            };
        }
        Err(error) => log::warn!(target: LOG_TARGET, "MCP server settings unreadable ({error:?})"),
    }
}

#[tauri::command]
pub fn get_mcp_server_status(state: State<'_, McpServerState>) -> McpServerStatusDto {
    state.status()
}

#[tauri::command]
pub async fn save_mcp_server_settings(
    input: SaveMcpServerSettingsInput,
    state: State<'_, McpServerState>,
    credentials: State<'_, KeyringCredentialStore>,
) -> Result<McpServerStatusDto, AgentCommandError> {
    let result = async {
        let settings = McpServerSettings {
            enabled: input.enabled,
            port: input.port,
        }
        .validated()
        .map_err(|error| AgentCommandError::Invalid {
            message: error.to_string(),
        })?;
        state.store.save(&settings)?;
        Ok(state.apply(settings, &credentials).await)
    }
    .await;
    crate::logging::logged(LOG_TARGET, "save MCP server settings", result)
}

/// The address and token to paste into the agent's configuration. The only
/// path by which the token leaves Rust, on an explicit copy.
#[tauri::command]
pub async fn get_mcp_server_connection(
    state: State<'_, McpServerState>,
    credentials: State<'_, KeyringCredentialStore>,
) -> Result<McpServerConnectionDto, AgentCommandError> {
    let result = async {
        let token =
            token(&credentials).map_err(|message| AgentCommandError::Credentials { message })?;
        Ok(McpServerConnectionDto {
            url: state.status().url,
            token,
        })
    }
    .await;
    crate::logging::logged(LOG_TARGET, "read MCP server connection", result)
}

/// A new token; the running server restarts with it, so the old one stops
/// working at once.
#[tauri::command]
pub async fn regenerate_mcp_server_token(
    state: State<'_, McpServerState>,
    credentials: State<'_, KeyringCredentialStore>,
) -> Result<McpServerStatusDto, AgentCommandError> {
    let result = async {
        rotate_mcp_server_token(&*credentials).map_err(|error| AgentCommandError::Credentials {
            message: error.to_string(),
        })?;
        let settings = state.load()?;
        Ok(state.apply(settings, &credentials).await)
    }
    .await;
    crate::logging::logged(LOG_TARGET, "regenerate MCP server token", result)
}

/// The workbench receives external agents' calls on this channel until it
/// detaches or the page goes away. A new attachment replaces the previous one.
#[tauri::command]
pub fn attach_mcp_bridge(
    on_event: Channel<McpEventDto>,
    state: State<'_, McpServerState>,
) -> McpServerStatusDto {
    *lock(&state.bridge.channel) = Some(on_event);
    state.status()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetachMcpBridgeInput {
    pub channel_id: u32,
}

/// Only the channel that attached is removed, so a quick detach and attach
/// (a remount) cannot drop the newer one.
#[tauri::command]
pub fn detach_mcp_bridge(input: DetachMcpBridgeInput, state: State<'_, McpServerState>) {
    let mut channel = lock(&state.bridge.channel);
    if channel
        .as_ref()
        .is_some_and(|channel| channel.id() == input.channel_id)
    {
        *channel = None;
    }
}
