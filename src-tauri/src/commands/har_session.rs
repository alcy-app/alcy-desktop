//! Recording of the HAR recorder kept on disk so an unexpected close does not
//! lose it (`alcy_storage::HarSessionStore`).

use alcy_storage::{HarSessionChange, HarSessionStore, StorageError};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenHarSessionInput {
    pub root_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteHarSessionInput {
    pub root_path: String,
    pub changes: Vec<HarSessionChange>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearHarSessionInput {
    pub root_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadInterruptedHarSessionInput {
    pub root_path: String,
    pub offset: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveInterruptedHarSessionInput {
    pub root_path: String,
    /// `true` puts the calls back in the recording; `false` deletes them.
    pub restore: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InterruptedHarSessionDto {
    pub entries: usize,
    pub last_recorded_at_ms: Option<u64>,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HarSessionPageDto {
    pub entries: Vec<Value>,
    pub next_offset: Option<u64>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum HarSessionError {
    Storage { message: String },
}

impl From<StorageError> for HarSessionError {
    fn from(error: StorageError) -> Self {
        Self::Storage {
            message: error.to_string(),
        }
    }
}

/// Sets aside a recording an unexpected close left behind and describes it,
/// or returns `null`.
#[tauri::command]
pub async fn open_har_session(
    input: OpenHarSessionInput,
    store: tauri::State<'_, HarSessionStore>,
) -> Result<Option<InterruptedHarSessionDto>, HarSessionError> {
    let summary = run_blocking("open the recording", &store, move |store| {
        store.open(&input.root_path)
    })
    .await?;
    Ok(summary.map(|summary| InterruptedHarSessionDto {
        entries: summary.entries,
        last_recorded_at_ms: summary.last_recorded_at_ms,
    }))
}

#[tauri::command]
pub async fn write_har_session(
    input: WriteHarSessionInput,
    store: tauri::State<'_, HarSessionStore>,
) -> Result<(), HarSessionError> {
    run_blocking("write the recording", &store, move |store| {
        store.write(&input.root_path, &input.changes)
    })
    .await
}

/// Ends the recording in progress: cleared by the person, or a normal close.
#[tauri::command]
pub async fn clear_har_session(
    input: ClearHarSessionInput,
    store: tauri::State<'_, HarSessionStore>,
) -> Result<(), HarSessionError> {
    run_blocking("clear the recording", &store, move |store| {
        store.clear(&input.root_path)
    })
    .await
}

#[tauri::command]
pub async fn read_interrupted_har_session(
    input: ReadInterruptedHarSessionInput,
    store: tauri::State<'_, HarSessionStore>,
) -> Result<HarSessionPageDto, HarSessionError> {
    let page = run_blocking("read the interrupted recording", &store, move |store| {
        store.read_interrupted(&input.root_path, input.offset)
    })
    .await?;
    Ok(HarSessionPageDto {
        entries: page.entries,
        next_offset: page.next_offset,
    })
}

#[tauri::command]
pub async fn resolve_interrupted_har_session(
    input: ResolveInterruptedHarSessionInput,
    store: tauri::State<'_, HarSessionStore>,
) -> Result<(), HarSessionError> {
    run_blocking("resolve the interrupted recording", &store, move |store| {
        if input.restore {
            store.restore_interrupted(&input.root_path)
        } else {
            store.discard_interrupted(&input.root_path)
        }
    })
    .await
}

async fn run_blocking<T: Send + 'static>(
    operation: &str,
    store: &HarSessionStore,
    task: impl FnOnce(HarSessionStore) -> Result<T, StorageError> + Send + 'static,
) -> Result<T, HarSessionError> {
    let store = store.clone();
    let result = match tauri::async_runtime::spawn_blocking(move || task(store)).await {
        Ok(result) => result.map_err(HarSessionError::from),
        Err(error) => Err(HarSessionError::Storage {
            message: error.to_string(),
        }),
    };
    crate::logging::logged("alcy::har", operation, result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn changes_use_the_interface_format() {
        let input: WriteHarSessionInput = serde_json::from_value(json!({
            "rootPath": "/work/api",
            "changes": [{ "append": { "id": "a" } }, { "remove": "a" }]
        }))
        .unwrap();

        assert_eq!(
            input.changes,
            [
                HarSessionChange::Append(json!({ "id": "a" })),
                HarSessionChange::Remove("a".into())
            ]
        );
    }
}
