//! Mapping helpers shared by the source formats.

use std::collections::HashSet;

use alcy_domain::{
    Authentication, BodyPayload, Endpoint, Environment, EnvironmentVariable, HeaderEntry,
    HttpMethod, ProtocolId, RawBodyLanguage, Request, RequestDocument, SavedRequest,
    UrlEncodedField, WebSocketCall, WebSocketMessageFormat,
};
use serde_json::Value;

use crate::CollectionImportError;

const MAX_TREE_DEPTH: usize = 128;

pub(crate) struct IdGenerator {
    next: u64,
}

impl IdGenerator {
    pub(crate) fn new() -> Self {
        Self { next: 1 }
    }

    pub(crate) fn next(&mut self, kind: &str) -> String {
        let id = format!("imported-{kind}-{}", self.next);
        self.next += 1;
        id
    }
}

pub(crate) fn environment_from_pairs(
    name: impl Into<String>,
    value: Option<&Value>,
    name_key: &str,
    private: bool,
    ids: &mut IdGenerator,
) -> Result<Option<Environment>, CollectionImportError> {
    let mut variables = Vec::new();
    for pair in value.and_then(Value::as_array).into_iter().flatten() {
        if pair.get("enabled").and_then(Value::as_bool) == Some(false)
            || pair
                .get("disabled")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        {
            continue;
        }
        let Some(variable_name) = non_empty(pair.get(name_key).and_then(Value::as_str)) else {
            continue;
        };
        let variable_private =
            private || pair.get("type").and_then(Value::as_str) == Some("secret");
        let variable = EnvironmentVariable::new(
            variable_name,
            normalize_templates(&pair.get("value").map(value_text).unwrap_or_default()),
            variable_private,
        )?;
        upsert_variable(&mut variables, variable);
    }
    if variables.is_empty() {
        return Ok(None);
    }
    Ok(Some(Environment::new(
        ids.next("environment"),
        name,
        variables,
    )?))
}

pub(crate) fn variables_from_object(
    value: Option<&Value>,
    private: bool,
) -> Result<Vec<EnvironmentVariable>, CollectionImportError> {
    let mut variables = Vec::new();
    if let Some(Value::Object(object)) = value {
        flatten_variables(object, "", private, &mut variables)?;
    }
    Ok(variables)
}

pub(crate) fn flatten_variables(
    object: &serde_json::Map<String, Value>,
    prefix: &str,
    private: bool,
    variables: &mut Vec<EnvironmentVariable>,
) -> Result<(), CollectionImportError> {
    for (name, value) in object {
        let full_name = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}.{name}")
        };
        if let Value::Object(child) = value {
            flatten_variables(child, &full_name, private, variables)?;
            continue;
        }
        let variable =
            EnvironmentVariable::new(&full_name, normalize_templates(&value_text(value)), private)?;
        upsert_variable(variables, variable);
    }
    Ok(())
}

pub(crate) fn merge_variables(
    mut base: Vec<EnvironmentVariable>,
    overrides: Vec<EnvironmentVariable>,
) -> Vec<EnvironmentVariable> {
    for variable in overrides {
        upsert_variable(&mut base, variable);
    }
    base
}

pub(crate) fn upsert_variable(
    variables: &mut Vec<EnvironmentVariable>,
    variable: EnvironmentVariable,
) {
    if let Some(index) = variables
        .iter()
        .position(|existing| existing.name() == variable.name())
    {
        variables[index] = variable;
    } else {
        variables.push(variable);
    }
}

pub(crate) fn raw_language_from_mime(mime: &str) -> RawBodyLanguage {
    let mime = mime.split(';').next().unwrap_or(mime).trim();
    match mime {
        "" => RawBodyLanguage::Json,
        "application/json" => RawBodyLanguage::Json,
        "application/xml" | "text/xml" => RawBodyLanguage::Xml,
        "text/html" => RawBodyLanguage::Html,
        "application/javascript" | "text/javascript" => RawBodyLanguage::JavaScript,
        _ => RawBodyLanguage::Text,
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn build_request(
    ids: &mut IdGenerator,
    name: &str,
    method: Option<&str>,
    url: String,
    headers: Vec<HeaderEntry>,
    authentication: Authentication,
    protocol: ProtocolId,
    body: String,
    variables: String,
    body_payload: BodyPayload,
) -> Result<SavedRequest, CollectionImportError> {
    let method = http_method(method.unwrap_or("POST"))?;
    let request = Request::new(
        Endpoint::saved(normalize_templates(&url)),
        RequestDocument::new(protocol, normalize_templates(&body)),
        normalize_templates(&variables),
        headers,
        authentication,
    )
    .with_method(method)
    .with_body_payload(body_payload);
    SavedRequest::new(ids.next("request"), name, request).map_err(Into::into)
}

pub(crate) fn http_method(value: &str) -> Result<HttpMethod, CollectionImportError> {
    match value.to_ascii_uppercase().as_str() {
        "GET" => Ok(HttpMethod::Get),
        "POST" => Ok(HttpMethod::Post),
        "PUT" => Ok(HttpMethod::Put),
        "PATCH" => Ok(HttpMethod::Patch),
        "DELETE" => Ok(HttpMethod::Delete),
        "HEAD" => Ok(HttpMethod::Head),
        "OPTIONS" => Ok(HttpMethod::Options),
        other => Err(CollectionImportError::Invalid(format!(
            "método HTTP não suportado: {other}"
        ))),
    }
}

pub(crate) fn map_headers(
    value: Option<&Value>,
    name_key: &str,
) -> Result<Vec<HeaderEntry>, CollectionImportError> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|header| {
            let name = single_line(header.get(name_key).and_then(Value::as_str)?);
            let name = name.trim();
            if name.is_empty() {
                return None;
            }
            let value = header
                .get("value")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let enabled = !header
                .get("disabled")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            Some(
                HeaderEntry::new(name, normalize_templates(&single_line(value)), enabled)
                    .map_err(Into::into),
            )
        })
        .collect()
}

/// Headers cannot contain newlines; join multiline values with spaces.
pub(crate) fn single_line(value: &str) -> String {
    if !value.contains(['\r', '\n']) {
        return value.to_string();
    }
    value
        .split(['\r', '\n'])
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

pub(crate) fn ensure_content_type(
    headers: &mut Vec<HeaderEntry>,
    value: &str,
) -> Result<(), CollectionImportError> {
    if !headers
        .iter()
        .any(|header| header.name().eq_ignore_ascii_case("content-type"))
    {
        headers.push(HeaderEntry::new("Content-Type", value, true)?);
    }
    Ok(())
}

pub(crate) fn append_query_values(url: &mut String, values: Option<&Value>, name_key: &str) {
    for value in values
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|value| {
            !value
                .get("disabled")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
    {
        let Some(name) = value.get(name_key).and_then(Value::as_str) else {
            continue;
        };
        if name.is_empty() {
            continue;
        }
        append_query(
            url,
            name,
            value
                .get("value")
                .and_then(Value::as_str)
                .unwrap_or_default(),
        );
    }
}

pub(crate) fn append_query(url: &mut String, name: &str, value: &str) {
    url.push(if url.contains('?') { '&' } else { '?' });
    url.push_str(name);
    if !value.is_empty() {
        url.push('=');
        url.push_str(value);
    }
}

pub(crate) fn pairs_text(value: Option<&Value>, name_key: &str) -> String {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|pair| {
            !pair
                .get("disabled")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        })
        .filter_map(|pair| {
            let name = pair.get(name_key).and_then(Value::as_str)?;
            if name.is_empty() {
                return None;
            }
            let value = pair
                .get("value")
                .and_then(Value::as_str)
                .unwrap_or_default();
            Some(format!("{name}={value}"))
        })
        .collect::<Vec<_>>()
        .join("&")
}

/// Like `pairs_text`, but preserve structured pairs, including disabled ones,
/// so `BodyPayload::UrlEncoded` reopens as individually editable rows.
pub(crate) fn pairs_fields(value: Option<&Value>, name_key: &str) -> Vec<UrlEncodedField> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|pair| {
            let name = pair.get(name_key).and_then(Value::as_str)?;
            if name.is_empty() {
                return None;
            }
            let value = pair
                .get("value")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let enabled = !pair
                .get("disabled")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            Some(UrlEncodedField {
                name: normalize_templates(name),
                value: normalize_templates(value),
                enabled,
            })
        })
        .collect()
}

pub(crate) fn json_text(
    value: Option<&Value>,
    fallback: &str,
) -> Result<String, CollectionImportError> {
    match value {
        Some(Value::String(text)) if !text.trim().is_empty() => Ok(text.clone()),
        Some(Value::String(_)) | None | Some(Value::Null) => Ok(fallback.to_string()),
        Some(value) => serde_json::to_string_pretty(value)
            .map_err(|error| CollectionImportError::Invalid(error.to_string())),
    }
}

pub(crate) fn value_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

pub(crate) fn string_or_array(value: Option<&Value>, separator: &str) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join(separator),
        _ => String::new(),
    }
}

pub(crate) fn required_text(
    value: Option<&Value>,
    message: &str,
) -> Result<String, CollectionImportError> {
    non_empty(value.and_then(Value::as_str))
        .map(str::to_string)
        .ok_or_else(|| CollectionImportError::Invalid(message.to_string()))
}

pub(crate) fn text_or<'a>(value: Option<&'a Value>, fallback: &'a str) -> &'a str {
    non_empty(value.and_then(Value::as_str)).unwrap_or(fallback)
}

pub(crate) fn non_empty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

pub(crate) fn check_depth(depth: usize) -> Result<(), CollectionImportError> {
    if depth > MAX_TREE_DEPTH {
        return Err(CollectionImportError::Invalid(
            "hierarquia de pastas excede o limite suportado".to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn unique_name(candidate: &str, used: &mut HashSet<String>) -> String {
    if used.insert(candidate.to_string()) {
        return candidate.to_string();
    }
    let mut index = 2;
    loop {
        let candidate = format!("{candidate} ({index})");
        if used.insert(candidate.clone()) {
            return candidate;
        }
        index += 1;
    }
}

pub(crate) fn normalize_templates(value: &str) -> String {
    let mut result = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(start) = rest.find("{{") {
        result.push_str(&rest[..start]);
        let after_start = &rest[start + 2..];
        let Some(end) = after_start.find("}}") else {
            result.push_str(&rest[start..]);
            return result;
        };
        let inner = after_start[..end].trim();
        let normalized = inner.strip_prefix("_.").map(str::trim).unwrap_or(inner);
        result.push_str("{{");
        result.push_str(normalized);
        result.push_str("}}");
        rest = &after_start[end + 2..];
    }
    result.push_str(rest);
    result
}

/// `ws://` or `wss://`, case-insensitively.
pub(crate) fn is_websocket_url(url: &str) -> bool {
    url.trim().split_once("://").is_some_and(|(scheme, _)| {
        scheme.eq_ignore_ascii_case("ws") || scheme.eq_ignore_ascii_case("wss")
    })
}

/// Builds a saved WebSocket request (spec 0140).
#[allow(clippy::too_many_arguments)]
pub(crate) fn websocket_request(
    ids: &mut IdGenerator,
    name: &str,
    url: String,
    headers: Vec<HeaderEntry>,
    authentication: Authentication,
    message: String,
    message_format: WebSocketMessageFormat,
    subprotocols: Vec<String>,
) -> Result<SavedRequest, CollectionImportError> {
    let request = Request::new(
        Endpoint::saved(normalize_templates(&url)),
        RequestDocument::new(ProtocolId::WebSocket, normalize_templates(&message)),
        String::new(),
        headers,
        authentication,
    )
    .with_method(HttpMethod::Get)
    .with_body_payload(BodyPayload::None)
    .with_websocket(WebSocketCall {
        subprotocols,
        message_format,
        ..WebSocketCall::default()
    });
    SavedRequest::new(ids.next("request"), name, request).map_err(Into::into)
}

/// Headers of a scope and what is inside it: the closest one wins.
pub(crate) fn merge_headers(outer: &[HeaderEntry], own: Vec<HeaderEntry>) -> Vec<HeaderEntry> {
    let mut headers: Vec<HeaderEntry> = outer
        .iter()
        .filter(|header| {
            !own.iter()
                .any(|closer| closer.name().eq_ignore_ascii_case(header.name()))
        })
        .cloned()
        .collect();
    headers.extend(own);
    headers
}
