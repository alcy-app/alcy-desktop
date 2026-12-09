use std::fs;
use std::path::Path;

use alcy_collection_import::{
    CollectionImportError, HarArchive, HarArchiveBody, HarArchiveEntry, HarArchiveLimits,
    HarBodyEncoding, HarNameValue, HarTimings, read_har_archive as read_archive,
};
use serde::{Deserialize, Serialize};

use crate::commands::picked_paths::{NOT_PICKED_MESSAGE, PickedPaths};

/// Larger files are refused before reading: the whole document is parsed
/// in memory.
const MAX_HAR_FILE_BYTES: u64 = 64 * 1024 * 1024;

/// Same cap as the recorder (`use-recorder-state.ts`) and the bodies of
/// flow outputs, so an opened archive stays as bounded as a recording.
const LIMITS: HarArchiveLimits = HarArchiveLimits {
    max_entries: 1000,
    max_body_bytes: 256 * 1024,
    max_total_body_bytes: 16 * 1024 * 1024,
};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadHarArchiveInput {
    pub path: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ReadHarArchiveError {
    /// The file is not a HAR (or not JSON at all).
    NotHar {
        message: String,
    },
    TooLarge {
        limit_bytes: u64,
    },
    File {
        message: String,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarArchiveDto {
    pub file_name: String,
    pub creator: Option<String>,
    pub omitted_entries: usize,
    pub entries: Vec<HarArchiveEntryDto>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarNameValueDto {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarCookieDto {
    pub name: String,
    pub value: String,
    pub domain: Option<String>,
    pub path: Option<String>,
    pub expires: Option<String>,
    pub http_only: bool,
    pub secure: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarBodyDto {
    pub text: String,
    /// `text` or `base64`, as `ResponseBodyEncoding`.
    pub encoding: &'static str,
    pub mime_type: String,
    pub size_bytes: Option<u64>,
    pub truncated: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarTimingsDto {
    pub blocked: Option<f64>,
    pub dns: Option<f64>,
    pub connect: Option<f64>,
    pub ssl: Option<f64>,
    pub send: Option<f64>,
    pub wait: Option<f64>,
    pub receive: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarArchiveEntryDto {
    pub started_date_time: String,
    pub time_ms: Option<f64>,
    pub method: String,
    pub url: String,
    pub http_version: String,
    pub request_headers: Vec<HarNameValueDto>,
    pub request_body: HarBodyDto,
    pub status: u16,
    pub status_text: String,
    pub response_headers: Vec<HarNameValueDto>,
    pub cookies: Vec<HarCookieDto>,
    pub response_body: HarBodyDto,
    pub server_ip_address: Option<String>,
    pub timings: HarTimingsDto,
    pub error: Option<String>,
}

/// Reads a `.har` the person picked or dropped to show it in the recorder
/// panel, without creating a collection. The archive comes back bounded
/// (`LIMITS`), so it does not break the large-data invariant.
#[tauri::command]
pub async fn read_har_archive(
    input: ReadHarArchiveInput,
    picked: tauri::State<'_, PickedPaths>,
) -> Result<HarArchiveDto, ReadHarArchiveError> {
    let result = async {
        // Only files from the open dialog or a drop (ADR 0081).
        if !picked.allows(Path::new(&input.path)) {
            return Err(ReadHarArchiveError::File {
                message: NOT_PICKED_MESSAGE.to_string(),
            });
        }
        let path = input.path;
        tauri::async_runtime::spawn_blocking(move || read_file(Path::new(&path)))
            .await
            .unwrap_or_else(|error| {
                Err(ReadHarArchiveError::File {
                    message: error.to_string(),
                })
            })
    }
    .await;
    crate::logging::logged("alcy::import", "abrir HAR no gravador", result)
}

fn read_file(path: &Path) -> Result<HarArchiveDto, ReadHarArchiveError> {
    let file_error = |error: std::io::Error| ReadHarArchiveError::File {
        message: error.to_string(),
    };
    let metadata = fs::metadata(path).map_err(file_error)?;
    if !metadata.is_file() {
        return Err(ReadHarArchiveError::File {
            message: "not a file".to_string(),
        });
    }
    if metadata.len() > MAX_HAR_FILE_BYTES {
        return Err(ReadHarArchiveError::TooLarge {
            limit_bytes: MAX_HAR_FILE_BYTES,
        });
    }
    let raw = fs::read_to_string(path).map_err(file_error)?;
    let archive = read_archive(&raw, &LIMITS).map_err(|error| match error {
        CollectionImportError::NotRecognized => ReadHarArchiveError::NotHar {
            message: "the file is not a HAR".to_string(),
        },
        other => ReadHarArchiveError::NotHar {
            message: other.to_string(),
        },
    })?;
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default()
        .to_string();
    Ok(to_dto(file_name, archive))
}

fn to_dto(file_name: String, archive: HarArchive) -> HarArchiveDto {
    HarArchiveDto {
        file_name,
        creator: archive.creator,
        omitted_entries: archive.omitted_entries,
        entries: archive.entries.into_iter().map(entry_dto).collect(),
    }
}

fn entry_dto(entry: HarArchiveEntry) -> HarArchiveEntryDto {
    HarArchiveEntryDto {
        started_date_time: entry.started_date_time,
        time_ms: entry.time_ms,
        method: entry.method,
        url: entry.url,
        http_version: entry.http_version,
        request_headers: name_values(entry.request_headers),
        request_body: body_dto(entry.request_body),
        status: entry.status,
        status_text: entry.status_text,
        response_headers: name_values(entry.response_headers),
        cookies: entry
            .cookies
            .into_iter()
            .map(|cookie| HarCookieDto {
                name: cookie.name,
                value: cookie.value,
                domain: cookie.domain,
                path: cookie.path,
                expires: cookie.expires,
                http_only: cookie.http_only,
                secure: cookie.secure,
            })
            .collect(),
        response_body: body_dto(entry.response_body),
        server_ip_address: entry.server_ip_address,
        timings: timings_dto(entry.timings),
        error: entry.error,
    }
}

fn name_values(values: Vec<HarNameValue>) -> Vec<HarNameValueDto> {
    values
        .into_iter()
        .map(|item| HarNameValueDto {
            name: item.name,
            value: item.value,
        })
        .collect()
}

fn body_dto(body: HarArchiveBody) -> HarBodyDto {
    HarBodyDto {
        text: body.text,
        encoding: match body.encoding {
            HarBodyEncoding::Text => "text",
            HarBodyEncoding::Base64 => "base64",
        },
        mime_type: body.mime_type,
        size_bytes: body.size_bytes,
        truncated: body.truncated,
    }
}

fn timings_dto(timings: HarTimings) -> HarTimingsDto {
    HarTimingsDto {
        blocked: timings.blocked,
        dns: timings.dns,
        connect: timings.connect,
        ssl: timings.ssl,
        send: timings.send,
        wait: timings.wait,
        receive: timings.receive,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn temp_file(name: &str, content: &str) -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "alcy-read-har-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::SeqCst)
        ));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        fs::write(&path, content).unwrap();
        path
    }

    #[test]
    fn reads_a_har_file_with_its_name() {
        let path = temp_file(
            "session.har",
            r#"{"log":{"version":"1.2","creator":{"name":"Alcy"},"entries":[{"startedDateTime":"2026-10-15T10:00:00Z","time":5,"request":{"method":"GET","url":"https://a.test"},"response":{"status":200,"content":{"size":2,"mimeType":"text/plain","text":"ok"}}}]}}"#,
        );

        let dto = read_file(&path).unwrap();

        assert_eq!(dto.file_name, "session.har");
        assert_eq!(dto.creator.as_deref(), Some("Alcy"));
        assert_eq!(dto.entries[0].response_body.text, "ok");
        assert_eq!(dto.entries[0].response_body.encoding, "text");
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn refuses_documents_that_are_not_har() {
        let path = temp_file("collection.json", r#"{"info":{"name":"x"},"item":[]}"#);

        assert!(matches!(
            read_file(&path),
            Err(ReadHarArchiveError::NotHar { .. })
        ));
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }
}
