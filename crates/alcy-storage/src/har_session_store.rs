use std::collections::HashSet;
use std::fs;
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::agent_session_store::write_atomically;
use crate::local_secrets::LocalSecrets;
use crate::storage_error::StorageError;

/// Same cap as the recorder panel: older calls leave the recording first.
const MAX_ENTRIES: usize = 1000;
/// Past this size the journal is rewritten keeping only its newest calls.
const MAX_JOURNAL_BYTES: u64 = 96 * 1024 * 1024;
const COMPACTED_JOURNAL_BYTES: usize = 64 * 1024 * 1024;
/// Text of the calls in one page, so a long recording never crosses the IPC
/// boundary at once. A page always carries at least one call.
const PAGE_BYTES: usize = 1024 * 1024;

/// One change of the recording in progress.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HarSessionChange {
    /// A recorded call, as the interface keeps it; it always has an `id`.
    Append(Value),
    Remove(String),
}

/// A recording that was still open when the app closed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HarSessionSummary {
    pub entries: usize,
    pub last_recorded_at_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HarSessionPage {
    pub entries: Vec<Value>,
    /// Where the next page starts; `None` after the last one.
    pub next_offset: Option<u64>,
}

struct Inner {
    root: PathBuf,
    secrets: LocalSecrets,
    /// Changes and rotations of the same files never interleave.
    guard: Mutex<()>,
}

/// Recording of the HAR recorder, kept only to survive an unexpected close.
///
/// Each workspace has up to two journals in the app data folder, outside the
/// workspace: the recording in progress, removed on a normal close, and the
/// one found at startup, kept until the person restores or discards it. Calls
/// carry real credentials, so each line is sealed with the local key.
#[derive(Clone)]
pub struct HarSessionStore {
    inner: Arc<Inner>,
}

/// A call read back from a journal, with the sealed line it came from.
struct StoredCall {
    sealed: String,
    entry: Value,
}

impl HarSessionStore {
    pub fn new(root: PathBuf, secrets: LocalSecrets) -> Self {
        Self {
            inner: Arc::new(Inner {
                root,
                secrets,
                guard: Mutex::new(()),
            }),
        }
    }

    /// Adds changes to the recording in progress.
    pub fn write(&self, workspace: &str, changes: &[HarSessionChange]) -> Result<(), StorageError> {
        if changes.is_empty() {
            return Ok(());
        }
        let keys = self.inner.secrets.keys()?;
        let mut lines = String::new();
        for change in changes {
            let json = serde_json::to_string(change).map_err(write_error)?;
            let sealed = keys
                .encrypt(&json)
                .map_err(|error| StorageError::Secrets(error.to_string()))?;
            lines.push_str(&sealed);
            lines.push('\n');
        }

        let _guard = self.lock();
        let path = self.current_path(workspace);
        append(&path, lines.as_bytes())?;
        if fs::metadata(&path).map_err(read_error)?.len() > MAX_JOURNAL_BYTES {
            let calls = self.read_calls(&path)?;
            write_atomically(&path, &join_lines(&calls))?;
        }
        Ok(())
    }

    /// Ends the recording in progress: nothing of it is left to restore.
    pub fn clear(&self, workspace: &str) -> Result<(), StorageError> {
        let _guard = self.lock();
        remove_if_exists(&self.current_path(workspace))
    }

    /// Called when the workspace opens. A recording still in progress on disk
    /// belongs to an app that closed unexpectedly: it is set aside, after any
    /// earlier one not decided yet, and described for the person to choose.
    pub fn open(&self, workspace: &str) -> Result<Option<HarSessionSummary>, StorageError> {
        let _guard = self.lock();
        let current_path = self.current_path(workspace);
        let interrupted_path = self.interrupted_path(workspace);
        let mut calls = self.read_calls(&interrupted_path)?;
        if current_path.exists() {
            calls.extend(self.read_calls(&current_path)?);
            retain_newest(&mut calls);
            if !calls.is_empty() {
                write_atomically(&interrupted_path, &join_lines(&calls))?;
            }
            remove_if_exists(&current_path)?;
        }
        if calls.is_empty() {
            // Nothing readable is left (e.g. sealed with a key that is gone).
            remove_if_exists(&interrupted_path)?;
            return Ok(None);
        }
        Ok(Some(HarSessionSummary {
            entries: calls.len(),
            last_recorded_at_ms: calls
                .iter()
                .filter_map(|call| call.entry.get("executedAtMs").and_then(Value::as_u64))
                .max(),
        }))
    }

    /// Reads the calls set aside by `open`, one page at a time from offset 0.
    pub fn read_interrupted(
        &self,
        workspace: &str,
        offset: u64,
    ) -> Result<HarSessionPage, StorageError> {
        let _guard = self.lock();
        let mut file = match fs::File::open(self.interrupted_path(workspace)) {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Ok(HarSessionPage {
                    entries: Vec::new(),
                    next_offset: None,
                });
            }
            Err(error) => return Err(read_error(error)),
        };
        file.seek(SeekFrom::Start(offset)).map_err(read_error)?;
        let mut reader = std::io::BufReader::new(file);
        let keys = self.inner.secrets.keys()?;

        let mut entries = Vec::new();
        let mut page_bytes = 0;
        let mut next_offset = offset;
        while page_bytes < PAGE_BYTES {
            let mut line = Vec::new();
            let read =
                std::io::BufRead::read_until(&mut reader, b'\n', &mut line).map_err(read_error)?;
            if read == 0 {
                return Ok(HarSessionPage {
                    entries,
                    next_offset: None,
                });
            }
            next_offset += read as u64;
            page_bytes += read;
            let change = std::str::from_utf8(&line)
                .ok()
                .and_then(|sealed| keys.decrypt(sealed.trim_end()).ok())
                .and_then(|json| serde_json::from_str(&json).ok());
            if let Some(HarSessionChange::Append(entry)) = change {
                entries.push(entry);
            }
        }
        Ok(HarSessionPage {
            entries,
            next_offset: Some(next_offset),
        })
    }

    /// The calls set aside go back to the recording in progress, before the
    /// ones already in it.
    pub fn restore_interrupted(&self, workspace: &str) -> Result<(), StorageError> {
        let _guard = self.lock();
        let interrupted_path = self.interrupted_path(workspace);
        let current_path = self.current_path(workspace);
        let mut lines = read_bytes(&interrupted_path)?;
        lines.extend(read_bytes(&current_path)?);
        if !lines.is_empty() {
            write_atomically(&current_path, &lines)?;
        }
        remove_if_exists(&interrupted_path)
    }

    pub fn discard_interrupted(&self, workspace: &str) -> Result<(), StorageError> {
        let _guard = self.lock();
        remove_if_exists(&self.interrupted_path(workspace))
    }

    /// Calls left in a journal, oldest first. A line that cannot be read (cut
    /// by the crash, or sealed with a key that is gone) is skipped.
    fn read_calls(&self, path: &Path) -> Result<Vec<StoredCall>, StorageError> {
        let bytes = read_bytes(path)?;
        if bytes.is_empty() {
            return Ok(Vec::new());
        }
        let keys = self.inner.secrets.keys()?;
        let mut calls = Vec::new();
        let mut removed = HashSet::new();
        for line in bytes.split(|byte| *byte == b'\n') {
            let Ok(sealed) = std::str::from_utf8(line) else {
                continue;
            };
            let Ok(json) = keys.decrypt(sealed) else {
                continue;
            };
            match serde_json::from_str(&json) {
                Ok(HarSessionChange::Append(entry)) => calls.push(StoredCall {
                    sealed: sealed.to_string(),
                    entry,
                }),
                Ok(HarSessionChange::Remove(id)) => {
                    removed.insert(id);
                }
                Err(_) => {}
            }
        }
        calls.retain(|call| {
            call.entry
                .get("id")
                .and_then(Value::as_str)
                .is_some_and(|id| !removed.contains(id))
        });
        retain_newest(&mut calls);
        Ok(calls)
    }

    fn lock(&self) -> MutexGuard<'_, ()> {
        self.inner
            .guard
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn current_path(&self, workspace: &str) -> PathBuf {
        self.journal_path(workspace, "current")
    }

    fn interrupted_path(&self, workspace: &str) -> PathBuf {
        self.journal_path(workspace, "interrupted")
    }

    fn journal_path(&self, workspace: &str, state: &str) -> PathBuf {
        let digest = ring::digest::digest(&ring::digest::SHA256, workspace.as_bytes());
        let name: String = digest.as_ref()[..12]
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        self.inner.root.join(format!("{name}.{state}.jsonl"))
    }
}

/// Drops the oldest calls past the count and size limits.
fn retain_newest(calls: &mut Vec<StoredCall>) {
    let mut bytes = 0;
    let kept = calls
        .iter()
        .rev()
        .take(MAX_ENTRIES)
        .take_while(|call| {
            bytes += call.sealed.len() + 1;
            bytes <= COMPACTED_JOURNAL_BYTES
        })
        .count();
    calls.drain(..calls.len() - kept);
}

fn join_lines(calls: &[StoredCall]) -> Vec<u8> {
    let mut lines = Vec::new();
    for call in calls {
        lines.extend_from_slice(call.sealed.as_bytes());
        lines.push(b'\n');
    }
    lines
}

fn append(path: &Path, bytes: &[u8]) -> Result<(), StorageError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(write_error)?;
    }
    let mut file = fs::OpenOptions::new()
        .create(true)
        .read(true)
        .append(true)
        .open(path)
        .map_err(write_error)?;
    // A line cut by a crash must not swallow the next one.
    if file.metadata().map_err(read_error)?.len() > 0 {
        let mut last = [0];
        file.seek(SeekFrom::End(-1)).map_err(read_error)?;
        file.read_exact(&mut last).map_err(read_error)?;
        if last != [b'\n'] {
            file.write_all(b"\n").map_err(write_error)?;
        }
    }
    file.write_all(bytes).map_err(write_error)
}

fn read_bytes(path: &Path) -> Result<Vec<u8>, StorageError> {
    match fs::read(path) {
        Ok(bytes) => Ok(bytes),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(read_error(error)),
    }
}

fn remove_if_exists(path: &Path) -> Result<(), StorageError> {
    match fs::remove_file(path) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(write_error(error)),
        _ => Ok(()),
    }
}

fn read_error(error: std::io::Error) -> StorageError {
    StorageError::Read(error.to_string())
}

fn write_error(error: impl std::fmt::Display) -> StorageError {
    StorageError::Write(error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_secrets::tests::{temp_key_path, test_secrets};
    use serde_json::json;

    const WORKSPACE: &str = "/work/api";

    fn temp_root() -> PathBuf {
        temp_key_path().with_file_name("har-sessions")
    }

    fn call(id: &str, body: &str) -> HarSessionChange {
        HarSessionChange::Append(json!({ "id": id, "executedAtMs": 1000, "body": body }))
    }

    fn ids(entries: &[Value]) -> Vec<&str> {
        entries
            .iter()
            .filter_map(|entry| entry["id"].as_str())
            .collect()
    }

    fn interrupted(store: &HarSessionStore) -> Vec<Value> {
        let mut entries = Vec::new();
        let mut offset = 0;
        loop {
            let page = store.read_interrupted(WORKSPACE, offset).unwrap();
            entries.extend(page.entries);
            match page.next_offset {
                Some(next) => offset = next,
                None => return entries,
            }
        }
    }

    #[test]
    fn a_recording_left_open_can_be_read_back_after_a_restart() {
        let root = temp_root();
        let secrets = test_secrets();
        let store = HarSessionStore::new(root.clone(), secrets.clone());
        assert_eq!(store.open(WORKSPACE).unwrap(), None);
        store
            .write(WORKSPACE, &[call("a", "1"), call("b", "2"), call("c", "3")])
            .unwrap();
        store
            .write(WORKSPACE, &[HarSessionChange::Remove("b".into())])
            .unwrap();

        let reopened = HarSessionStore::new(root, secrets);
        let summary = HarSessionSummary {
            entries: 2,
            last_recorded_at_ms: Some(1000),
        };
        assert_eq!(reopened.open(WORKSPACE).unwrap(), Some(summary.clone()));
        assert_eq!(ids(&interrupted(&reopened)), ["a", "c"]);
        // Undecided, it is offered again, and other workspaces never see it.
        assert_eq!(reopened.open(WORKSPACE).unwrap(), Some(summary));
        assert_eq!(reopened.open("/work/other").unwrap(), None);
    }

    #[test]
    fn a_recording_that_was_closed_normally_is_not_offered() {
        let store = HarSessionStore::new(temp_root(), test_secrets());
        store.write(WORKSPACE, &[call("a", "1")]).unwrap();

        store.clear(WORKSPACE).unwrap();
        store.clear(WORKSPACE).unwrap();

        assert_eq!(store.open(WORKSPACE).unwrap(), None);
    }

    #[test]
    fn restored_calls_survive_another_crash_and_discarded_ones_do_not() {
        let store = HarSessionStore::new(temp_root(), test_secrets());
        store.write(WORKSPACE, &[call("a", "1")]).unwrap();
        store.open(WORKSPACE).unwrap();
        store.write(WORKSPACE, &[call("b", "2")]).unwrap();

        store.restore_interrupted(WORKSPACE).unwrap();
        assert!(interrupted(&store).is_empty());
        assert_eq!(store.open(WORKSPACE).unwrap().unwrap().entries, 2);
        assert_eq!(ids(&interrupted(&store)), ["a", "b"]);

        store.discard_interrupted(WORKSPACE).unwrap();
        assert_eq!(store.open(WORKSPACE).unwrap(), None);
    }

    #[test]
    fn an_undecided_recording_is_kept_when_the_next_one_crashes_too() {
        let store = HarSessionStore::new(temp_root(), test_secrets());
        store.write(WORKSPACE, &[call("a", "1")]).unwrap();
        store.open(WORKSPACE).unwrap();
        store.write(WORKSPACE, &[call("b", "2")]).unwrap();

        assert_eq!(store.open(WORKSPACE).unwrap().unwrap().entries, 2);
        assert_eq!(ids(&interrupted(&store)), ["a", "b"]);
    }

    #[test]
    fn a_line_cut_by_the_crash_loses_only_that_call() {
        let store = HarSessionStore::new(temp_root(), test_secrets());
        store
            .write(WORKSPACE, &[call("a", "1"), call("b", "2")])
            .unwrap();
        let path = store.current_path(WORKSPACE);
        let bytes = fs::read(&path).unwrap();
        fs::write(&path, &bytes[..bytes.len() - 10]).unwrap();
        store.write(WORKSPACE, &[call("c", "3")]).unwrap();

        store.open(WORKSPACE).unwrap();

        assert_eq!(ids(&interrupted(&store)), ["a", "c"]);
    }

    #[test]
    fn calls_are_sealed_on_disk_and_unreadable_ones_are_dropped() {
        let root = temp_root();
        let store = HarSessionStore::new(root.clone(), test_secrets());
        store
            .write(WORKSPACE, &[call("a", "Bearer s3cr3t")])
            .unwrap();
        let path = store.current_path(WORKSPACE);
        let raw = fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("s3cr3t"));

        let other_key = HarSessionStore::new(root, test_secrets());
        assert_eq!(other_key.open(WORKSPACE).unwrap(), None);
        assert!(!path.exists());
    }

    #[test]
    fn long_recordings_are_read_in_pages_and_keep_the_newest_calls() {
        let store = HarSessionStore::new(temp_root(), test_secrets());
        let body = "x".repeat(200 * 1024);
        let calls: Vec<_> = (0..12)
            .map(|index| call(&format!("big-{index}"), &body))
            .collect();
        store.write(WORKSPACE, &calls).unwrap();
        store.open(WORKSPACE).unwrap();

        let first = store.read_interrupted(WORKSPACE, 0).unwrap();
        assert!(first.entries.len() < 12);
        assert!(first.next_offset.is_some());
        assert_eq!(interrupted(&store).len(), 12);

        let small: Vec<_> = (0..MAX_ENTRIES)
            .map(|index| call(&format!("small-{index}"), ""))
            .collect();
        store.write(WORKSPACE, &small).unwrap();
        assert_eq!(store.open(WORKSPACE).unwrap().unwrap().entries, MAX_ENTRIES);
        assert_eq!(ids(&interrupted(&store))[0], "small-0");
    }
}
