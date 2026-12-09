//! Reads a HAR (HTTP Archive 1.2) to show it in the recorder panel as it
//! was recorded, instead of turning it into a collection (`har.rs`, spec
//! 0127). Requests, responses, cookies and timings are kept; the result is
//! bounded so it can cross the IPC boundary: at most
//! `HarArchiveLimits::max_entries` entries, each body capped at
//! `max_body_bytes` and all bodies together at `max_total_body_bytes`.
//! Whatever is left out is reported (`omitted_entries`, `truncated`), never
//! dropped silently.

use serde_json::{Map, Value};

use super::CollectionImportError;
use super::har::is_har;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HarArchiveLimits {
    pub max_entries: usize,
    pub max_body_bytes: usize,
    pub max_total_body_bytes: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HarArchive {
    /// `log.creator.name` (and version), when the file names one.
    pub creator: Option<String>,
    /// Entries in the file that were not returned: past `max_entries` or
    /// without a request URL.
    pub omitted_entries: usize,
    pub entries: Vec<HarArchiveEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HarNameValue {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HarArchiveCookie {
    pub name: String,
    pub value: String,
    pub domain: Option<String>,
    pub path: Option<String>,
    pub expires: Option<String>,
    pub http_only: bool,
    pub secure: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HarBodyEncoding {
    Text,
    Base64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HarArchiveBody {
    pub text: String,
    pub encoding: HarBodyEncoding,
    pub mime_type: String,
    /// Size the file declares (`content.size`), or the text's own size.
    pub size_bytes: Option<u64>,
    /// Only the start of the body was kept, or none of it (base64 that does
    /// not fit is left out whole because a cut one does not decode).
    pub truncated: bool,
}

/// Phases in milliseconds; `None` when the file has `-1` or nothing.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct HarTimings {
    pub blocked: Option<f64>,
    pub dns: Option<f64>,
    pub connect: Option<f64>,
    pub ssl: Option<f64>,
    pub send: Option<f64>,
    pub wait: Option<f64>,
    pub receive: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HarArchiveEntry {
    /// `startedDateTime` as written (ISO 8601); the interface parses it.
    pub started_date_time: String,
    pub time_ms: Option<f64>,
    pub method: String,
    pub url: String,
    pub http_version: String,
    pub request_headers: Vec<HarNameValue>,
    pub request_body: HarArchiveBody,
    /// `0` when the call got no response.
    pub status: u16,
    pub status_text: String,
    pub response_headers: Vec<HarNameValue>,
    pub cookies: Vec<HarArchiveCookie>,
    pub response_body: HarArchiveBody,
    pub server_ip_address: Option<String>,
    pub timings: HarTimings,
    /// Why the call failed, when the recorder said so (`response._error`).
    pub error: Option<String>,
}

pub fn read_har_archive(
    raw: &str,
    limits: &HarArchiveLimits,
) -> Result<HarArchive, CollectionImportError> {
    let value: Value =
        serde_json::from_str(raw.trim_start_matches('\u{feff}')).map_err(|error| {
            CollectionImportError::Invalid(format!("the file is not valid JSON: {error}"))
        })?;
    if !is_har(&value) {
        return Err(CollectionImportError::NotRecognized);
    }
    let log = value
        .get("log")
        .and_then(Value::as_object)
        .ok_or_else(|| invalid("HAR without a 'log' object"))?;
    if let Some(version) = log.get("version").and_then(Value::as_str)
        && !version.trim().is_empty()
        && !version.trim().starts_with("1.")
    {
        return Err(CollectionImportError::UnsupportedVersion(format!(
            "HAR {version}"
        )));
    }
    let entries = log
        .get("entries")
        .and_then(Value::as_array)
        .ok_or_else(|| invalid("HAR without a 'log.entries' list"))?;

    let mut budget = limits.max_total_body_bytes;
    let mut read = Vec::new();
    for entry in entries {
        if read.len() >= limits.max_entries {
            break;
        }
        if let Some(entry) = read_entry(entry, limits.max_body_bytes, &mut budget) {
            read.push(entry);
        }
    }
    Ok(HarArchive {
        creator: creator(log),
        omitted_entries: entries.len() - read.len(),
        entries: read,
    })
}

fn creator(log: &Map<String, Value>) -> Option<String> {
    let creator = log.get("creator")?;
    let name = text(creator, "name").trim().to_string();
    if name.is_empty() {
        return None;
    }
    let version = text(creator, "version").trim();
    Some(if version.is_empty() {
        name
    } else {
        format!("{name} {version}")
    })
}

fn read_entry(entry: &Value, max_body: usize, budget: &mut usize) -> Option<HarArchiveEntry> {
    let request = entry.get("request")?;
    let url = text(request, "url").trim();
    if url.is_empty() {
        return None;
    }
    let method = match text(request, "method").trim() {
        "" => "GET".to_string(),
        method => method.to_ascii_uppercase(),
    };
    let response = entry.get("response").unwrap_or(&Value::Null);
    let status = response
        .get("status")
        .and_then(Value::as_u64)
        .and_then(|status| u16::try_from(status).ok())
        .unwrap_or(0);
    let request_headers = name_values(request.get("headers"));
    let error = response
        .get("_error")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|error| !error.is_empty())
        .map(str::to_string);

    Some(HarArchiveEntry {
        started_date_time: text(entry, "startedDateTime").to_string(),
        time_ms: entry
            .get("time")
            .and_then(Value::as_f64)
            .filter(|time| *time >= 0.0),
        method,
        url: url.to_string(),
        http_version: text(request, "httpVersion").to_string(),
        request_body: request_body(request.get("postData"), max_body, budget),
        request_headers,
        status,
        status_text: text(response, "statusText").to_string(),
        response_headers: name_values(response.get("headers")),
        cookies: cookies(response.get("cookies")),
        response_body: response_body(response.get("content"), max_body, budget),
        server_ip_address: entry
            .get("serverIPAddress")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|address| !address.is_empty())
            .map(str::to_string),
        timings: timings(entry.get("timings")),
        error,
    })
}

fn request_body(post_data: Option<&Value>, max_body: usize, budget: &mut usize) -> HarArchiveBody {
    let Some(post_data) = post_data else {
        return empty_body("");
    };
    let mime_type = text(post_data, "mimeType").to_string();
    // Form posts may come as `params` instead of `text`.
    let body = match post_data.get("text").and_then(Value::as_str) {
        Some(body) => body.to_string(),
        None => post_data
            .get("params")
            .and_then(Value::as_array)
            .map(|params| {
                params
                    .iter()
                    .map(|param| format!("{}={}", text(param, "name"), text(param, "value")))
                    .collect::<Vec<_>>()
                    .join("&")
            })
            .unwrap_or_default(),
    };
    let size = body.len() as u64;
    bounded_body(
        body,
        HarBodyEncoding::Text,
        mime_type,
        Some(size),
        max_body,
        budget,
    )
}

fn response_body(content: Option<&Value>, max_body: usize, budget: &mut usize) -> HarArchiveBody {
    let Some(content) = content else {
        return empty_body("");
    };
    let mime_type = text(content, "mimeType").to_string();
    let encoding = if text(content, "encoding").eq_ignore_ascii_case("base64") {
        HarBodyEncoding::Base64
    } else {
        HarBodyEncoding::Text
    };
    let body = text(content, "text").to_string();
    let size = content
        .get("size")
        .and_then(Value::as_i64)
        .and_then(|size| u64::try_from(size).ok())
        .or(Some(body.len() as u64));
    bounded_body(body, encoding, mime_type, size, max_body, budget)
}

fn bounded_body(
    mut body: String,
    encoding: HarBodyEncoding,
    mime_type: String,
    size_bytes: Option<u64>,
    max_body: usize,
    budget: &mut usize,
) -> HarArchiveBody {
    let limit = max_body.min(*budget);
    let truncated = body.len() > limit;
    if truncated {
        match encoding {
            HarBodyEncoding::Base64 => body.clear(),
            HarBodyEncoding::Text => {
                let mut end = limit;
                while !body.is_char_boundary(end) {
                    end -= 1;
                }
                body.truncate(end);
            }
        }
    }
    *budget -= body.len();
    HarArchiveBody {
        text: body,
        encoding,
        mime_type,
        size_bytes,
        truncated,
    }
}

fn empty_body(mime_type: &str) -> HarArchiveBody {
    HarArchiveBody {
        text: String::new(),
        encoding: HarBodyEncoding::Text,
        mime_type: mime_type.to_string(),
        size_bytes: None,
        truncated: false,
    }
}

fn timings(value: Option<&Value>) -> HarTimings {
    let Some(value) = value else {
        return HarTimings::default();
    };
    let phase = |name: &str| {
        value
            .get(name)
            .and_then(Value::as_f64)
            .filter(|ms| *ms >= 0.0)
    };
    HarTimings {
        blocked: phase("blocked"),
        dns: phase("dns"),
        connect: phase("connect"),
        ssl: phase("ssl"),
        send: phase("send"),
        wait: phase("wait"),
        receive: phase("receive"),
    }
}

fn name_values(value: Option<&Value>) -> Vec<HarNameValue> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter(|item| !text(item, "name").is_empty())
                .map(|item| HarNameValue {
                    name: text(item, "name").to_string(),
                    value: text(item, "value").to_string(),
                })
                .collect()
        })
        .unwrap_or_default()
}

fn cookies(value: Option<&Value>) -> Vec<HarArchiveCookie> {
    let optional = |item: &Value, key: &str| {
        Some(text(item, key).trim())
            .filter(|value| !value.is_empty())
            .map(str::to_string)
    };
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter(|item| !text(item, "name").is_empty())
                .map(|item| HarArchiveCookie {
                    name: text(item, "name").to_string(),
                    value: text(item, "value").to_string(),
                    domain: optional(item, "domain"),
                    path: optional(item, "path"),
                    expires: optional(item, "expires"),
                    http_only: item
                        .get("httpOnly")
                        .and_then(Value::as_bool)
                        .unwrap_or(false),
                    secure: item.get("secure").and_then(Value::as_bool).unwrap_or(false),
                })
                .collect()
        })
        .unwrap_or_default()
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn invalid(message: &str) -> CollectionImportError {
    CollectionImportError::Invalid(message.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const LIMITS: HarArchiveLimits = HarArchiveLimits {
        max_entries: 500,
        max_body_bytes: 1024,
        max_total_body_bytes: 4096,
    };

    fn har(entries: Value) -> String {
        json!({
            "log": {
                "version": "1.2",
                "creator": {"name": "Browser", "version": "120"},
                "entries": entries,
            }
        })
        .to_string()
    }

    fn entry(url: &str) -> Value {
        json!({
            "startedDateTime": "2026-10-15T10:00:00.000Z",
            "time": 120.5,
            "request": {
                "method": "post",
                "url": url,
                "httpVersion": "HTTP/2",
                "headers": [{"name": "Content-Type", "value": "application/json"}],
                "postData": {"mimeType": "application/json", "text": "{\"a\":1}"}
            },
            "response": {
                "status": 201,
                "statusText": "Created",
                "headers": [{"name": "Set-Cookie", "value": "sid=1"}],
                "cookies": [{"name": "sid", "value": "1", "httpOnly": true}],
                "content": {"size": 11, "mimeType": "application/json", "text": "{\"ok\":true}"}
            },
            "serverIPAddress": "10.0.0.1",
            "timings": {"blocked": -1, "dns": 2, "connect": 10, "ssl": 6, "send": 1, "wait": 90, "receive": 11.5}
        })
    }

    #[test]
    fn reads_requests_responses_and_timings_as_recorded() {
        let archive =
            read_har_archive(&har(json!([entry("https://api.test/users")])), &LIMITS).unwrap();

        assert_eq!(archive.creator.as_deref(), Some("Browser 120"));
        assert_eq!(archive.omitted_entries, 0);
        let read = &archive.entries[0];
        assert_eq!(read.method, "POST");
        assert_eq!(read.url, "https://api.test/users");
        assert_eq!(read.status, 201);
        assert_eq!(read.status_text, "Created");
        assert_eq!(read.time_ms, Some(120.5));
        assert_eq!(read.request_body.text, "{\"a\":1}");
        assert_eq!(read.response_body.text, "{\"ok\":true}");
        assert_eq!(read.response_body.size_bytes, Some(11));
        assert_eq!(read.cookies[0].name, "sid");
        assert!(read.cookies[0].http_only);
        assert_eq!(read.server_ip_address.as_deref(), Some("10.0.0.1"));
        assert_eq!(read.timings.blocked, None);
        assert_eq!(read.timings.wait, Some(90.0));
        assert_eq!(read.timings.receive, Some(11.5));
    }

    #[test]
    fn reports_entries_past_the_cap_or_without_url() {
        let limits = HarArchiveLimits {
            max_entries: 2,
            ..LIMITS
        };
        let entries = json!([entry("https://a.test"), {"request": {"method": "GET"}}, entry("https://b.test"), entry("https://c.test")]);

        let archive = read_har_archive(&har(entries), &limits).unwrap();

        assert_eq!(archive.entries.len(), 2);
        assert_eq!(archive.entries[1].url, "https://b.test");
        assert_eq!(archive.omitted_entries, 2);
    }

    #[test]
    fn caps_each_body_and_the_total() {
        let mut big = entry("https://a.test");
        big["response"]["content"]["text"] = json!("é".repeat(700));
        let limits = HarArchiveLimits {
            max_entries: 10,
            max_body_bytes: 1001,
            max_total_body_bytes: 1010,
        };

        let archive =
            read_har_archive(&har(json!([big, entry("https://b.test")])), &limits).unwrap();

        let first = &archive.entries[0].response_body;
        assert!(first.truncated);
        assert_eq!(first.text.len(), 1000, "cut on a character boundary");
        assert_eq!(first.size_bytes, Some(11), "keeps the declared size");
        let second = &archive.entries[1];
        assert!(second.request_body.truncated);
        assert!(second.response_body.truncated);
        assert!(second.response_body.text.is_empty());
    }

    #[test]
    fn leaves_out_base64_bodies_that_do_not_fit() {
        let mut image = entry("https://a.test/logo.png");
        image["response"]["content"] = json!({"size": 4000, "mimeType": "image/png", "encoding": "base64", "text": "A".repeat(2000)});

        let archive = read_har_archive(&har(json!([image])), &LIMITS).unwrap();

        let body = &archive.entries[0].response_body;
        assert_eq!(body.encoding, HarBodyEncoding::Base64);
        assert!(body.truncated);
        assert!(body.text.is_empty());
    }

    #[test]
    fn keeps_failed_calls_and_form_params() {
        let failed = json!({
            "startedDateTime": "2026-10-15T10:00:00.000Z",
            "time": -1,
            "request": {
                "method": "POST",
                "url": "https://down.test",
                "postData": {"mimeType": "application/x-www-form-urlencoded", "params": [{"name": "a", "value": "1"}, {"name": "b", "value": "2"}]}
            },
            "response": {"status": 0, "_error": "net::ERR_CONNECTION_REFUSED"}
        });

        let archive = read_har_archive(&har(json!([failed])), &LIMITS).unwrap();

        let read = &archive.entries[0];
        assert_eq!(read.status, 0);
        assert_eq!(read.time_ms, None);
        assert_eq!(read.error.as_deref(), Some("net::ERR_CONNECTION_REFUSED"));
        assert_eq!(read.request_body.text, "a=1&b=2");
    }

    #[test]
    fn rejects_documents_that_are_not_har() {
        assert_eq!(
            read_har_archive("{\"info\":{}}", &LIMITS),
            Err(CollectionImportError::NotRecognized)
        );
        assert!(matches!(
            read_har_archive("not json", &LIMITS),
            Err(CollectionImportError::Invalid(_))
        ));
        assert!(matches!(
            read_har_archive(
                &json!({"log": {"version": "2.0", "entries": []}}).to_string(),
                &LIMITS
            ),
            Err(CollectionImportError::UnsupportedVersion(_))
        ));
    }

    #[test]
    fn accepts_an_empty_archive() {
        let archive = read_har_archive(&har(json!([])), &LIMITS).unwrap();
        assert!(archive.entries.is_empty());
    }
}
