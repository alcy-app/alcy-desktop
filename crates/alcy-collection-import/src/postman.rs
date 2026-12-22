//! Postman collections (v2.0 and v2.1), environments, globals and full data
//! exports.

use std::collections::HashSet;

use alcy_domain::{
    ApiDocsSourceKind, BodyPayload, Collection, Environment, ExampleResponse,
    ExampleResponseHeader, Folder, FormDataField, FormDataFieldValue, HeaderEntry, PostScriptOrder,
    ProtocolId, RawBodyLanguage, RequestExample, RouteParameter, SavedRequest,
};
use serde_json::Value;

use crate::auth::{AuthScope, ImportedAuth};
use crate::docs::ParameterFields;
use crate::script_translation::ScriptDialect;
use crate::session::{ImportSession, ImportWarningCode, ScriptOwner};
use crate::support::{
    append_query_values, build_request, check_depth, ensure_content_type, environment_from_pairs,
    http_method, json_text, map_headers, non_empty, normalize_templates, pairs_fields, pairs_text,
    raw_language_from_mime, string_or_array, text_or, unique_name, value_text,
};
use crate::{
    CollectionImportError, FALLBACK_COLLECTION_NAME, FALLBACK_FOLDER_NAME, FALLBACK_REQUEST_NAME,
    ImportedCollectionData,
};

const GLOBALS_NAME: &str = "Globals";

fn session() -> ImportSession {
    ImportSession::new(ApiDocsSourceKind::Postman, ScriptDialect::Postman)
}

/// `None` when `value` is not from Postman.
pub(crate) fn parse(
    value: &Value,
) -> Option<Result<ImportedCollectionData, CollectionImportError>> {
    match value.get("_postman_variable_scope").and_then(Value::as_str) {
        Some("environment") => return Some(map_variable_export(value, "Imported Environment")),
        Some("globals") => return Some(map_variable_export(value, GLOBALS_NAME)),
        _ => {}
    }
    if let Some(schema) = check_schema(value) {
        return Some(schema.and_then(|()| {
            let mut session = session();
            let collection = map_collection(value, &mut HashSet::new(), &mut session)?;
            Ok(session.finish(vec![collection], Vec::new()))
        }));
    }
    if is_legacy_collection(value) {
        return Some(Err(legacy_collection_error()));
    }
    is_data_dump(value).then(|| map_data_dump(value))
}

/// Return `None` when no collection schema is declared, otherwise whether the
/// declared version (v2.0 or v2.1) is supported.
fn check_schema(value: &Value) -> Option<Result<(), CollectionImportError>> {
    let schema = value.pointer("/info/schema").and_then(Value::as_str)?;
    if !(schema.contains("postman.com") && schema.contains("collection")) {
        return None;
    }
    if schema.contains("/v2.0") || schema.contains("/v2.1") {
        return Some(Ok(()));
    }
    Some(Err(CollectionImportError::UnsupportedVersion(
        schema.to_string(),
    )))
}

/// Legacy v1 format: a flat request list sorted by `order`.
fn is_legacy_collection(value: &Value) -> bool {
    value.get("order").is_some_and(Value::is_array)
        && value.get("requests").is_some_and(Value::is_array)
}

fn legacy_collection_error() -> CollectionImportError {
    CollectionImportError::UnsupportedVersion(
        "coleção v1 (exporte a coleção novamente no formato v2.1)".to_string(),
    )
}

/// Full data backup (`{"version": 1, "collections": [...],
/// "environments": [...], "globals": [...]}`). Alcy shares the root shape,
/// so extra keys or external-format collections identify this format.
fn is_data_dump(value: &Value) -> bool {
    let Some(collections) = value.get("collections").and_then(Value::as_array) else {
        return false;
    };
    ["environments", "globals", "headerPresets"]
        .iter()
        .any(|key| value.get(key).is_some())
        || collections.iter().any(|collection| {
            is_legacy_collection(collection) || check_schema(collection).is_some()
        })
}

fn map_data_dump(value: &Value) -> Result<ImportedCollectionData, CollectionImportError> {
    let list = |key: &str| {
        value
            .get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
    };
    let mut session = session();
    let mut collection_names = HashSet::new();
    let mut collections = Vec::new();
    for entry in list("collections") {
        if is_legacy_collection(entry) {
            return Err(legacy_collection_error());
        }
        check_schema(entry).ok_or_else(|| {
            CollectionImportError::Invalid("coleção do backup não reconhecida".to_string())
        })??;
        collections.push(map_collection(entry, &mut collection_names, &mut session)?);
    }

    let mut environment_names = HashSet::new();
    let mut environments = Vec::new();
    for environment in list("environments") {
        let name = unique_name(
            text_or(environment.get("name"), "Imported Environment"),
            &mut environment_names,
        );
        environments.extend(environment_from_pairs(
            name,
            environment.get("values"),
            "key",
            false,
            &mut session.ids,
        )?);
    }
    environments.extend(environment_from_pairs(
        unique_name(GLOBALS_NAME, &mut environment_names),
        value.get("globals"),
        "key",
        false,
        &mut session.ids,
    )?);

    if collections.is_empty() && environments.is_empty() {
        return Err(CollectionImportError::Invalid(
            "nenhuma coleção encontrada".to_string(),
        ));
    }
    Ok(session.finish(collections, environments))
}

fn map_variable_export(
    value: &Value,
    fallback_name: &str,
) -> Result<ImportedCollectionData, CollectionImportError> {
    let mut session = session();
    let name = text_or(value.get("name"), fallback_name);
    let environment =
        environment_from_pairs(name, value.get("values"), "key", false, &mut session.ids)?
            .ok_or_else(|| CollectionImportError::Invalid("ambiente sem variáveis".to_string()))?;
    Ok(session.finish(Vec::new(), vec![environment]))
}

fn map_collection(
    value: &Value,
    names: &mut HashSet<String>,
    session: &mut ImportSession,
) -> Result<Collection, CollectionImportError> {
    let name = unique_name(
        text_or(value.pointer("/info/name"), FALLBACK_COLLECTION_NAME),
        names,
    );
    let items = value
        .get("item")
        .and_then(Value::as_array)
        .ok_or_else(|| CollectionImportError::Invalid("campo 'item' ausente".to_string()))?;
    session.enter(&name);
    let (authentication, scope) =
        map_auth(value.get("auth"), session).into_scope(&AuthScope::default());
    let scripts = session.scripts(
        ScriptOwner::Collection,
        &event_source(value.get("event"), "prerequest"),
        &event_source(value.get("event"), "test"),
    );
    let (folders, requests) = map_items(items, &scope, session, 0)?;
    let variables = scope_variables(value.get("variable"), session)?;
    session.leave();
    Ok(
        Collection::new(session.ids.next("collection"), name, folders, requests)?
            .with_authentication(authentication)
            .with_scripts(scripts, PostScriptOrder::OuterFirst)
            .with_variables(variables)?,
    )
}

fn scope_variables(
    value: Option<&Value>,
    session: &mut ImportSession,
) -> Result<Vec<alcy_domain::EnvironmentVariable>, CollectionImportError> {
    let environment = environment_from_pairs("Variables", value, "key", false, &mut session.ids)?;
    session.variables(
        environment
            .as_ref()
            .map(Environment::variables)
            .unwrap_or_default()
            .to_vec(),
    )
}

fn map_items(
    items: &[Value],
    inherited: &AuthScope,
    session: &mut ImportSession,
    depth: usize,
) -> Result<(Vec<Folder>, Vec<SavedRequest>), CollectionImportError> {
    check_depth(depth)?;
    let mut folders = Vec::new();
    let mut requests = Vec::new();
    let mut folder_names = HashSet::new();
    let mut request_names = HashSet::new();

    for item in items {
        if let Some(children) = item.get("item").and_then(Value::as_array) {
            let name = unique_name(
                text_or(item.get("name"), FALLBACK_FOLDER_NAME),
                &mut folder_names,
            );
            session.enter(&name);
            let (authentication, scope) = map_auth(item.get("auth"), session).into_scope(inherited);
            let scripts = session.scripts(
                ScriptOwner::Folder,
                &event_source(item.get("event"), "prerequest"),
                &event_source(item.get("event"), "test"),
            );
            let (child_folders, child_requests) = map_items(children, &scope, session, depth + 1)?;
            let variables = scope_variables(
                item.get("variable").or_else(|| item.get("variables")),
                session,
            )?;
            session.leave();
            folders.push(
                Folder::new(
                    session.ids.next("folder"),
                    name,
                    child_folders,
                    child_requests,
                )?
                .with_authentication(authentication)
                .with_scripts(scripts)
                .with_variables(variables)?,
            );
            continue;
        }

        let label = text_or(item.get("name"), FALLBACK_REQUEST_NAME);
        let request = match item.get("request") {
            // A request given only by its address is a GET.
            Some(Value::String(url)) => serde_json::json!({ "url": url }),
            Some(request) if request.is_object() => request.clone(),
            _ => {
                session.skip(label, ImportWarningCode::InvalidEntry, "");
                continue;
            }
        };
        let method = text_or(request.get("method"), "GET");
        if http_method(method).is_err() {
            session.skip(label, ImportWarningCode::UnsupportedMethod, method);
            continue;
        }
        let name = unique_name(label, &mut request_names);
        session.enter(&name);
        let mut saved = map_request(&request, &name, inherited, session)?;
        let scripts = session.scripts(
            ScriptOwner::Request,
            &event_source(item.get("event"), "prerequest"),
            &event_source(item.get("event"), "test"),
        );
        saved.request = saved
            .request
            .with_scripts(scripts.pre_request, scripts.post_response);
        let examples = map_examples(item.get("response"), &saved, inherited, session)?;
        session.leave();
        let url = request.get("url");
        requests.push(session.document(
            saved.with_examples(examples),
            request.get("description").or(item.get("description")),
            ParameterFields {
                query: url.and_then(|url| url.get("query")),
                headers: request.get("header"),
                path: url.and_then(|url| url.get("variable")),
                name_key: "key",
            },
        ));
    }

    Ok((folders, requests))
}

fn map_request(
    request: &Value,
    name: &str,
    inherited: &AuthScope,
    session: &mut ImportSession,
) -> Result<SavedRequest, CollectionImportError> {
    let mut url = map_url(request.get("url"));
    let mut headers = request_headers(request.get("header"))?;
    let authentication = map_auth(request.get("auth"), session).into_request(inherited, &mut url);
    let (protocol, body, variables, payload) =
        map_body(request.get("body"), &mut headers, session)?;
    let mut saved = build_request(
        &mut session.ids,
        name,
        Some(text_or(request.get("method"), "GET")),
        url,
        headers,
        authentication,
        protocol,
        body,
        variables,
        payload,
    )?;
    saved.request = saved
        .request
        .with_route_parameters(route_parameters(request.pointer("/url/variable")));
    session.check_request(&mut saved);
    Ok(saved)
}

fn route_parameters(value: Option<&Value>) -> Vec<RouteParameter> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|parameter| {
            // Old exports name the parameter only by its `id`.
            let name = non_empty(
                parameter
                    .get("key")
                    .or_else(|| parameter.get("id"))
                    .and_then(Value::as_str),
            )?;
            Some(RouteParameter {
                name: name.to_string(),
                value: normalize_templates(
                    &parameter.get("value").map(value_text).unwrap_or_default(),
                ),
            })
        })
        .collect()
}

/// A list of objects, or the whole block as text.
fn request_headers(value: Option<&Value>) -> Result<Vec<HeaderEntry>, CollectionImportError> {
    let Some(text) = value.and_then(Value::as_str) else {
        return map_headers(value, "key");
    };
    text.lines()
        .filter_map(|line| line.split_once(':'))
        .filter(|(name, _)| !name.trim().is_empty())
        .map(|(name, value)| {
            Ok(HeaderEntry::new(
                name.trim(),
                normalize_templates(value.trim()),
                true,
            )?)
        })
        .collect()
}

/// Saved responses, each with the request that produced it.
fn map_examples(
    value: Option<&Value>,
    saved: &SavedRequest,
    inherited: &AuthScope,
    session: &mut ImportSession,
) -> Result<Vec<RequestExample>, CollectionImportError> {
    let mut examples = Vec::new();
    let mut names = HashSet::new();
    for response in value.and_then(Value::as_array).into_iter().flatten() {
        if !response.is_object() {
            continue;
        }
        let name = unique_name(text_or(response.get("name"), "Example"), &mut names);
        let original = response.get("originalRequest").filter(|original| {
            original.is_object() && http_method(text_or(original.get("method"), "GET")).is_ok()
        });
        let request = match original {
            Some(original) => map_request(original, &name, inherited, session)?,
            None => {
                let copy = saved
                    .request
                    .clone()
                    .with_scripts(String::new(), String::new());
                SavedRequest::new(session.ids.next("request"), name, copy)?
            }
        };
        let headers = request_headers(response.get("header"))
            .unwrap_or_default()
            .into_iter()
            .map(|header| ExampleResponseHeader {
                name: header.name().to_string(),
                value: header.value().to_string(),
                enabled: header.enabled,
            })
            .collect::<Vec<_>>();
        let language = match response
            .get("_postman_previewlanguage")
            .and_then(Value::as_str)
        {
            Some("json") => RawBodyLanguage::Json,
            Some("xml") => RawBodyLanguage::Xml,
            Some("html") => RawBodyLanguage::Html,
            Some("javascript") => RawBodyLanguage::JavaScript,
            _ => headers
                .iter()
                .find(|header| header.name.eq_ignore_ascii_case("content-type"))
                .map_or(RawBodyLanguage::Text, |header| {
                    raw_language_from_mime(&header.value)
                }),
        };
        examples.push(RequestExample {
            request,
            response: ExampleResponse {
                status_code: response
                    .get("code")
                    .and_then(Value::as_u64)
                    .and_then(|code| u16::try_from(code).ok())
                    .unwrap_or(200),
                headers,
                body: response
                    .get("body")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                language,
            },
        });
    }
    Ok(examples)
}

/// The enabled scripts of an event, in order.
fn event_source(events: Option<&Value>, listen: &str) -> String {
    let disabled = |event: &Value| event.get("disabled").and_then(Value::as_bool) == Some(true);
    events
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|event| {
            !disabled(event) && event.get("listen").and_then(Value::as_str) == Some(listen)
        })
        .filter_map(|event| {
            // Old exports have the lines in the script itself.
            let script = event.get("script")?;
            Some(string_or_array(script.get("exec").or(Some(script)), "\n"))
        })
        .filter(|source| !source.trim().is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// Request URL, empty for saved drafts without an address, as in Alcy.
fn map_url(value: Option<&Value>) -> String {
    let Some(value) = value else {
        return String::new();
    };
    if let Some(raw) = non_empty(value.as_str()) {
        return raw.to_string();
    }
    if let Some(raw) = non_empty(value.get("raw").and_then(Value::as_str)) {
        return raw.to_string();
    }

    let protocol = value
        .get("protocol")
        .and_then(Value::as_str)
        .unwrap_or("https");
    let host = string_or_array(value.get("host"), ".");
    let path = string_or_array(value.get("path"), "/");
    if host.is_empty() {
        return String::new();
    }
    let port = value
        .get("port")
        .and_then(Value::as_str)
        .filter(|port| !port.is_empty())
        .map(|port| format!(":{port}"))
        .unwrap_or_default();
    let mut url = format!("{protocol}://{host}{port}");
    if !path.is_empty() {
        url.push('/');
        url.push_str(path.trim_start_matches('/'));
    }
    append_query_values(&mut url, value.get("query"), "key");
    url
}

type Body = (ProtocolId, String, String, BodyPayload);

fn map_body(
    body: Option<&Value>,
    headers: &mut Vec<HeaderEntry>,
    session: &mut ImportSession,
) -> Result<Body, CollectionImportError> {
    let rest = |text, payload| Ok((ProtocolId::Rest, text, String::new(), payload));
    let Some(body) = body.filter(|body| {
        !body.is_null() && body.get("disabled").and_then(Value::as_bool) != Some(true)
    }) else {
        return rest(String::new(), BodyPayload::None);
    };
    match body.get("mode").and_then(Value::as_str).unwrap_or_default() {
        "graphql" => {
            let graphql = body.get("graphql").unwrap_or(&Value::Null);
            let query = text_or(graphql.get("query"), "").to_string();
            let variables = json_text(graphql.get("variables"), "{}")?;
            Ok((ProtocolId::GraphQl, query, variables, BodyPayload::None))
        }
        "raw" => {
            let language = body
                .pointer("/options/raw/language")
                .and_then(Value::as_str);
            let content_type = match language {
                Some("json") => "application/json",
                Some("xml") => "application/xml",
                Some("html") => "text/html",
                Some("javascript") => "application/javascript",
                _ => "text/plain",
            };
            ensure_content_type(headers, content_type)?;
            let text = body.get("raw").map(value_text).unwrap_or_default();
            rest(
                text,
                BodyPayload::Raw {
                    language: raw_language(language),
                },
            )
        }
        "urlencoded" => {
            ensure_content_type(headers, "application/x-www-form-urlencoded")?;
            let fields = pairs_fields(body.get("urlencoded"), "key");
            let text = pairs_text(body.get("urlencoded"), "key");
            rest(text, BodyPayload::UrlEncoded(fields))
        }
        "formdata" => rest(
            String::new(),
            BodyPayload::FormData(form_data_fields(body.get("formdata"))),
        ),
        "file" => {
            let file = body.get("file").unwrap_or(&Value::Null);
            if let Some(path) = non_empty(
                file.as_str()
                    .or_else(|| file.get("src").and_then(Value::as_str)),
            ) {
                let file_path = path.to_string();
                return rest(String::new(), BodyPayload::Binary { file_path });
            }
            match file.get("content").and_then(Value::as_str) {
                Some(content) => rest(
                    content.to_string(),
                    BodyPayload::Raw {
                        language: RawBodyLanguage::Text,
                    },
                ),
                None => {
                    session.warn(ImportWarningCode::SkippedFile, "body");
                    rest(String::new(), BodyPayload::None)
                }
            }
        }
        "" => rest(String::new(), BodyPayload::None),
        mode => {
            session.warn(ImportWarningCode::UnsupportedBody, mode);
            rest(String::new(), BodyPayload::None)
        }
    }
}

/// Raw body language (`options.raw.language`), defaulting to JSON when the
/// export does not specify one.
fn raw_language(language: Option<&str>) -> RawBodyLanguage {
    match language {
        Some("json") | None => RawBodyLanguage::Json,
        Some("xml") => RawBodyLanguage::Xml,
        Some("html") => RawBodyLanguage::Html,
        Some("javascript") => RawBodyLanguage::JavaScript,
        _ => RawBodyLanguage::Text,
    }
}

/// Form-data fields: text or files (`type: "file"`, paths in `src`). A field
/// with several files becomes one field per file, as Alcy keeps them.
fn form_data_fields(value: Option<&Value>) -> Vec<FormDataField> {
    let mut fields = Vec::new();
    for field in value.and_then(Value::as_array).into_iter().flatten() {
        let Some(name) = non_empty(field.get("key").and_then(Value::as_str)) else {
            continue;
        };
        let enabled = field.get("disabled").and_then(Value::as_bool) != Some(true);
        let mut push = |value| {
            fields.push(FormDataField {
                name: normalize_templates(name),
                enabled,
                value,
            });
        };
        if field.get("type").and_then(Value::as_str) != Some("file") {
            let text = field.get("value").map(value_text).unwrap_or_default();
            push(FormDataFieldValue::Text(normalize_templates(&text)));
            continue;
        }
        let paths: Vec<&str> = match field.get("src") {
            Some(Value::String(path)) => vec![path],
            Some(Value::Array(paths)) => paths.iter().filter_map(Value::as_str).collect(),
            _ => Vec::new(),
        };
        if paths.is_empty() {
            push(FormDataFieldValue::File {
                file_path: String::new(),
            });
        }
        for path in paths {
            push(FormDataFieldValue::File {
                file_path: path.to_string(),
            });
        }
    }
    fields
}

fn map_auth(auth: Option<&Value>, session: &mut ImportSession) -> ImportedAuth {
    let Some(auth) = auth.filter(|auth| auth.is_object()) else {
        return ImportedAuth::Inherit;
    };
    let kind = text_or(auth.get("type"), "noauth");
    // A list of pairs in v2.1, an object in v2.0.
    let values = auth.get(kind);
    session.auth(kind, &|names: &[&str]| {
        names
            .iter()
            .find_map(|name| match values {
                Some(Value::Array(pairs)) => pairs
                    .iter()
                    .find(|pair| pair.get("key").and_then(Value::as_str) == Some(name))
                    .and_then(|pair| pair.get("value")),
                Some(values) => values.get(name),
                None => None,
            })
            .map(value_text)
    })
}

#[cfg(test)]
mod tests;
