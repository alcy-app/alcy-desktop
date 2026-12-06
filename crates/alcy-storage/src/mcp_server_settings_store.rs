use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;

use alcy_domain::McpServerSettings;
use serde::{Deserialize, Serialize};

use crate::storage_error::StorageError;

const CURRENT_VERSION: u32 = 1;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedFile {
    version: u32,
    enabled: bool,
    port: u16,
}

/// The local MCP server's settings (`mcp-server.json` in app data, ADR 0083).
/// The token is never written here: it lives in the system keyring.
pub struct McpServerSettingsStore {
    path: PathBuf,
}

impl McpServerSettingsStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    /// Without a file, the server is off on the default port.
    pub fn load(&self) -> Result<McpServerSettings, StorageError> {
        let raw = match fs::read_to_string(&self.path) {
            Ok(raw) => raw,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Ok(McpServerSettings::default());
            }
            Err(error) => return Err(StorageError::Read(error.to_string())),
        };
        let file: PersistedFile = serde_json::from_str(&raw)
            .map_err(|error| StorageError::Corrupted(error.to_string()))?;
        if file.version != CURRENT_VERSION {
            return Err(StorageError::UnsupportedVersion(file.version));
        }
        McpServerSettings {
            enabled: file.enabled,
            port: file.port,
        }
        .validated()
        .map_err(|error| StorageError::Corrupted(error.to_string()))
    }

    pub fn save(&self, settings: &McpServerSettings) -> Result<(), StorageError> {
        let file = PersistedFile {
            version: CURRENT_VERSION,
            enabled: settings.enabled,
            port: settings.port,
        };
        let json = serde_json::to_string_pretty(&file)
            .map_err(|error| StorageError::Write(error.to_string()))?;
        crate::agent_session_store::write_atomically(&self.path, json.as_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn temp_path() -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        std::env::temp_dir().join(format!(
            "alcy-mcp-server-settings-test-{}-{}.json",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ))
    }

    #[test]
    fn mcp_server_is_off_without_a_file() {
        let store = McpServerSettingsStore::new(temp_path());
        assert_eq!(store.load().unwrap(), McpServerSettings::default());
    }

    #[test]
    fn mcp_server_settings_roundtrip_without_the_token() {
        let path = temp_path();
        let store = McpServerSettingsStore::new(path.clone());
        let settings = McpServerSettings {
            enabled: true,
            port: 50_000,
        };
        store.save(&settings).unwrap();
        assert_eq!(store.load().unwrap(), settings);
        let raw = fs::read_to_string(&path).unwrap();
        assert!(raw.contains("\"version\": 1") && !raw.contains("token"));
        let _ = fs::remove_file(path);
    }

    #[test]
    fn mcp_server_files_from_other_versions_or_with_bad_ports_are_refused() {
        let path = temp_path();
        fs::write(&path, r#"{"version":2,"enabled":true,"port":50000}"#).unwrap();
        assert!(matches!(
            McpServerSettingsStore::new(path.clone()).load(),
            Err(StorageError::UnsupportedVersion(2))
        ));
        fs::write(&path, r#"{"version":1,"enabled":true,"port":80}"#).unwrap();
        assert!(matches!(
            McpServerSettingsStore::new(path.clone()).load(),
            Err(StorageError::Corrupted(_))
        ));
        let _ = fs::remove_file(path);
    }
}
