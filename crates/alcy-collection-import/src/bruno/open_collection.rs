//! OpenCollection 1.x, in a single document or in a folder of YAML files.

use alcy_domain::{
    ExampleResponse, ExampleResponseHeader, FormDataField, FormDataFieldValue, PostScriptOrder,
    RawBodyLanguage,
};
use serde_json::{Map, Value};

use super::bru_syntax::Pair;
use super::directory::{BrunoFile, child_folders};
use super::{
    Auth, Body, Directory, Documentation, Example, ImportedEnvironment, Item, Kind, Scope,
    file_fields,
};
use crate::session::ImportWarningCode;
use crate::support::{check_depth, is_websocket_url, normalize_templates, text_or, value_text};
use crate::{
    CollectionImportError, FALLBACK_COLLECTION_NAME, FALLBACK_FOLDER_NAME, FALLBACK_REQUEST_NAME,
    ImportedCollectionData,
};

/// Keys that hold what a request is about, by protocol.
const DETAILS: [&str; 5] = ["http", "graphql", "grpc", "websocket", "ws"];

pub(crate) fn parse(value: &Value) -> Result<ImportedCollectionData, CollectionImportError> {
    let version = text_or(value.get("opencollection"), "");
    if !version.starts_with("1.") {
        return Err(CollectionImportError::UnsupportedVersion(
            version.to_string(),
        ));
    }
    let sequential = [
        "/extensions/bruno/scripts/flow",
        "/config/scripts/flow",
        "/scripts/flow",
    ]
    .iter()
    .any(|path| value.pointer(path).and_then(Value::as_str) == Some("sequential"));
    let items = list(value.get("items").or_else(|| value.get("requests")));
    let mut root = read_items(items, 0)?;
    root.scope = read_scope(value, FALLBACK_COLLECTION_NAME);
    let environments = value
        .pointer("/config/environments")
        .or_else(|| value.get("environments"));
    let order = if sequential {
        PostScriptOrder::OuterFirst
    } else {
        PostScriptOrder::InnerFirst
    };
    super::map(root, read_environments(environments), order)
}

fn list(value: Option<&Value>) -> &[Value] {
    value
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

fn is_disabled(value: &Value) -> bool {
    value.get("disabled").and_then(Value::as_bool) == Some(true)
}

fn read_items(items: &[Value], depth: usize) -> Result<Directory, CollectionImportError> {
    check_depth(depth)?;
    let mut directory = Directory::default();
    for item in items {
        if let Some(children) = item
            .get("items")
            .or_else(|| item.get("children"))
            .and_then(Value::as_array)
        {
            let mut folder = read_items(children, depth + 1)?;
            folder.scope = read_scope(item, FALLBACK_FOLDER_NAME);
            directory.folders.push(folder);
        } else if item.get("type").and_then(Value::as_str) != Some("script") {
            directory.requests.push(read_request(item));
        }
    }
    Ok(directory)
}

/// Everything but the request itself: in `request` for collections and
/// folders, in `runtime` for requests.
fn read_scope(value: &Value, fallback_name: &str) -> Scope {
    let empty = Value::Null;
    let defaults = value.get("request").unwrap_or(&empty);
    let runtime = value.get("runtime").unwrap_or(&empty);
    let mut scope = Scope {
        name: text_or(
            value.pointer("/info/name").or_else(|| value.get("name")),
            fallback_name,
        )
        .to_string(),
        sequence: value.pointer("/info/seq").and_then(Value::as_i64),
        headers: read_pairs(defaults.get("headers")),
        auth: read_auth(defaults.get("auth")),
        documentation: Documentation {
            description: ["/docs", "/info/description", "/description"]
                .iter()
                .find_map(|path| value.pointer(path).or_else(|| defaults.pointer(path)))
                .cloned()
                .unwrap_or_default(),
            ..Documentation::default()
        },
        ..Scope::default()
    };
    for part in [defaults, runtime, value] {
        for variable in list(part.get("variables")) {
            scope.variables.extend(read_variable(variable));
        }
        read_scripts(part.get("scripts"), &mut scope);
        for assertion in list(part.get("assertions")) {
            let expected = assertion.get("value").map(value_text).unwrap_or_default();
            scope.assertions.push(Pair {
                name: text_or(assertion.get("expression"), "").to_string(),
                value: format!("{} {expected}", text_or(assertion.get("operator"), "eq"))
                    .trim_end()
                    .to_string(),
                enabled: !is_disabled(assertion),
            });
        }
        for action in list(part.get("actions")) {
            read_action(action, &mut scope);
        }
    }
    scope
}

/// `set-variable`: the value of an expression over the response.
fn read_action(action: &Value, scope: &mut Scope) {
    let target = text_or(action.pointer("/variable/scope"), "runtime");
    let phase = text_or(action.get("phase"), "after-response");
    if target != "runtime" || phase != "after-response" {
        scope.skipped.push((
            ImportWarningCode::SkippedScriptEvent,
            format!("set-variable ({target})"),
        ));
        return;
    }
    scope.captures.push(Pair {
        name: text_or(action.pointer("/variable/name"), "").to_string(),
        value: text_or(action.pointer("/selector/expression"), "undefined").to_string(),
        enabled: !is_disabled(action),
    });
}

fn read_scripts(scripts: Option<&Value>, scope: &mut Scope) {
    let mut add = |kind: &str, source: &str| {
        let target = match kind {
            "before-request" | "pre-request" | "preRequest" => &mut scope.pre_request,
            "after-response" | "post-response" | "postResponse" => &mut scope.post_response,
            "tests" | "test" => &mut scope.tests,
            "flow" => return,
            kind => {
                if !source.trim().is_empty() {
                    scope
                        .skipped
                        .push((ImportWarningCode::SkippedScriptEvent, kind.to_string()));
                }
                return;
            }
        };
        if !target.is_empty() {
            target.push('\n');
        }
        target.push_str(source.trim_end());
    };
    match scripts {
        Some(Value::Array(scripts)) => {
            for script in scripts {
                add(
                    text_or(script.get("type").or_else(|| script.get("event")), ""),
                    script
                        .get("code")
                        .or_else(|| script.get("script"))
                        .and_then(Value::as_str)
                        .unwrap_or_default(),
                );
            }
        }
        Some(Value::Object(scripts)) => {
            for (kind, script) in scripts {
                let source = script.as_str().or_else(|| script.get("script")?.as_str());
                add(kind, source.unwrap_or_default());
            }
        }
        _ => {}
    }
}

fn read_auth(value: Option<&Value>) -> Option<Auth> {
    let value = value.filter(|value| !value.is_null())?;
    if let Some(kind) = value.as_str() {
        return Some(Auth {
            kind: kind.to_string(),
            fields: Vec::new(),
        });
    }
    let mut fields = Vec::new();
    let mut add = |object: Option<&Map<String, Value>>| {
        for (name, value) in object.into_iter().flatten() {
            if !value.is_object() && !value.is_array() {
                fields.push((name.clone(), value_text(value)));
            }
        }
    };
    add(value.as_object());
    add(value.get("credentials").and_then(Value::as_object));
    Some(Auth {
        kind: text_or(value.get("type").or_else(|| value.get("mode")), "none").to_string(),
        fields,
    })
}

/// A list of `{ name, value, disabled }`, or an object of names and values.
fn read_pairs(value: Option<&Value>) -> Vec<Pair> {
    if let Some(object) = value.and_then(Value::as_object) {
        return object
            .iter()
            .map(|(name, value)| Pair {
                name: name.clone(),
                value: value_text(value),
                enabled: true,
            })
            .collect();
    }
    list(value)
        .iter()
        .map(|entry| Pair {
            name: text_or(entry.get("name"), "").to_string(),
            value: entry.get("value").map(value_text).unwrap_or_default(),
            enabled: !is_disabled(entry),
        })
        .filter(|pair| !pair.name.is_empty())
        .collect()
}

fn read_variable(entry: &Value) -> Option<Pair> {
    let value = match entry.get("value") {
        Some(Value::Array(variants)) => selected(variants).and_then(|variant| variant.get("value")),
        value => value,
    };
    Some(Pair {
        name: entry
            .get("name")
            .and_then(Value::as_str)?
            .trim()
            .to_string(),
        value: value
            .map(|value| value_text(value.get("data").unwrap_or(value)))
            .unwrap_or_default(),
        enabled: !is_disabled(entry),
    })
    .filter(|pair| !pair.name.is_empty())
}

/// The chosen one of several titled variants, or the first.
fn selected(variants: &[Value]) -> Option<&Value> {
    variants
        .iter()
        .find(|variant| variant.get("selected").and_then(Value::as_bool) == Some(true))
        .or_else(|| variants.first())
}

fn read_environments(value: Option<&Value>) -> Vec<ImportedEnvironment> {
    let entries = list(value);
    let variables = |entry: &Value| -> Vec<(Pair, bool)> {
        list(entry.get("variables"))
            .iter()
            .filter_map(|variable| {
                let secret = variable.get("secret").and_then(Value::as_bool) == Some(true);
                read_variable(variable).map(|pair| (pair, secret))
            })
            .collect()
    };
    entries
        .iter()
        .map(|entry| {
            // The values of the environment it extends come first, so its own
            // replace them.
            let base = entry
                .get("extends")
                .and_then(Value::as_str)
                .and_then(|base| {
                    entries
                        .iter()
                        .find(|other| other.get("name").and_then(Value::as_str) == Some(base))
                });
            let mut all = base.map(variables).unwrap_or_default();
            all.extend(variables(entry));
            ImportedEnvironment {
                name: text_or(entry.get("name"), "Imported Environment").to_string(),
                variables: all,
            }
        })
        .collect()
}

fn read_request(item: &Value) -> Item {
    // Some writers put the request in `request`; others, at the item itself.
    let holder = item
        .get("request")
        .filter(|request| {
            DETAILS.iter().any(|key| request.get(key).is_some()) || request.get("url").is_some()
        })
        .unwrap_or(item);
    let mut scope = read_scope(item, FALLBACK_REQUEST_NAME);
    let (protocol, details) = DETAILS
        .iter()
        .find_map(|key| holder.get(key).map(|details| (*key, details)))
        .unwrap_or(("", holder));
    let kind = item
        .pointer("/info/type")
        .or_else(|| item.get("type"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let url = text_or(details.get("url"), "").to_string();
    let kind = match (protocol, kind) {
        ("websocket" | "ws", _) | ("", "websocket" | "ws") => Kind::WebSocket,
        ("grpc", _) | ("", "grpc") => Kind::Grpc {
            method: text_or(details.get("method"), "").to_string(),
            has_proto: details
                .get("protoFilePath")
                .and_then(Value::as_str)
                .is_some_and(|path| !path.is_empty()),
        },
        ("graphql", _) => Kind::Http(text_or(details.get("method"), "POST").to_string()),
        ("http", _) | (_, "http" | "graphql" | "") if !is_websocket_url(&url) => {
            Kind::Http(text_or(details.get("method"), "GET").to_string())
        }
        ("http", _) | (_, "http" | "graphql" | "") => Kind::WebSocket,
        (_, kind) => Kind::Other(kind.to_string()),
    };

    scope.auth = read_auth(
        details
            .get("auth")
            .or_else(|| details.get("authentication"))
            .or_else(|| item.pointer("/runtime/auth")),
    );
    scope.headers = read_pairs(details.get("headers").or_else(|| details.get("metadata")));
    let is_path = |value: &&Value| value.get("type").and_then(Value::as_str) == Some("path");
    let params = list(details.get("params"));
    let path: Vec<Value> = params
        .iter()
        .filter(is_path)
        .chain(list(details.get("pathParameters")))
        .cloned()
        .collect();
    let query: Vec<Value> = params
        .iter()
        .filter(|param| !is_path(param))
        .cloned()
        .collect();
    let (query, path) = (Value::Array(query), Value::Array(path));
    if scope.documentation.description.is_null() {
        scope.documentation.description = details.get("description").cloned().unwrap_or_default();
    }
    scope.documentation.headers = details.get("headers").cloned().unwrap_or_default();
    let body = match &kind {
        Kind::Grpc { .. } | Kind::WebSocket => read_message(details.get("message")),
        _ => read_body(details.get("body"), protocol == "graphql"),
    };
    let mut request = Item {
        url,
        query: read_pairs(Some(&query)),
        path: read_pairs(Some(&path)),
        body,
        examples: list(item.get("examples"))
            .iter()
            .map(read_example)
            .collect(),
        ..Item::new(scope, kind)
    };
    request.scope.documentation.query = query;
    request.scope.documentation.path = path;
    request
}

fn read_message(value: Option<&Value>) -> Body {
    let message = match value {
        Some(Value::Array(variants)) => {
            selected(variants).and_then(|variant| variant.get("message"))
        }
        value => value,
    };
    let Some(message) = message else {
        return Body::None;
    };
    Body::Message {
        is_json: message.get("type").and_then(Value::as_str) == Some("json"),
        text: value_text(message.get("data").unwrap_or(message)),
    }
}

fn read_body(value: Option<&Value>, is_graphql: bool) -> Body {
    let body = match value {
        Some(Value::Array(variants)) => selected(variants).and_then(|variant| variant.get("body")),
        value => value,
    };
    let Some(body) = body.filter(|body| !body.is_null()) else {
        return if is_graphql {
            Body::GraphQl {
                query: String::new(),
                variables: String::new(),
            }
        } else {
            Body::None
        };
    };
    if is_graphql || body.get("query").is_some() {
        let variables = match body.get("variables") {
            Some(object @ (Value::Object(_) | Value::Array(_))) => {
                serde_json::to_string_pretty(object).unwrap_or_default()
            }
            value => value.map(value_text).unwrap_or_default(),
        };
        return Body::GraphQl {
            query: text_or(body.get("query"), "").to_string(),
            variables,
        };
    }
    if let Some(text) = body.as_str() {
        return Body::raw("json", text.to_string());
    }
    let data = ["data", "text", "json"]
        .iter()
        .find_map(|key| body.get(key));
    let kind = text_or(body.get("type"), "json");
    match kind {
        "none" => Body::None,
        "json" | "text" | "xml" | "sparql" => {
            Body::raw(kind, data.map(value_text).unwrap_or_default())
        }
        "html" => Body::Raw {
            language: RawBodyLanguage::Html,
            content_type: "text/html",
            text: data.map(value_text).unwrap_or_default(),
        },
        "form-urlencoded" => Body::UrlEncoded(read_pairs(data)),
        "multipart-form" => Body::Multipart(list(data).iter().flat_map(multipart_field).collect()),
        "file" => selected(list(data))
            .and_then(|file| file.get("filePath").and_then(Value::as_str))
            .map_or(Body::None, |path| Body::File(path.to_string())),
        kind => Body::Unsupported(kind.to_string()),
    }
}

fn multipart_field(entry: &Value) -> Vec<FormDataField> {
    let name = text_or(entry.get("name"), "");
    if name.is_empty() {
        return Vec::new();
    }
    let enabled = !is_disabled(entry);
    let value = entry.get("value");
    if entry.get("type").and_then(Value::as_str) == Some("file") {
        let paths = match value {
            Some(Value::Array(paths)) => paths.iter().map(value_text).collect(),
            Some(Value::String(path)) if !path.is_empty() => vec![path.clone()],
            _ => Vec::new(),
        };
        return file_fields(name, enabled, paths);
    }
    vec![FormDataField {
        name: normalize_templates(name),
        enabled,
        value: FormDataFieldValue::Text(normalize_templates(
            &value.map(value_text).unwrap_or_default(),
        )),
    }]
}

fn read_example(value: &Value) -> Example {
    let request = value.get("request").unwrap_or(&Value::Null);
    let response = value.get("response").unwrap_or(&Value::Null);
    let mut item = read_request(&serde_json::json!({ "http": request }));
    item.scope.name = text_or(value.get("name"), "Example").to_string();
    Example {
        item,
        response: ExampleResponse {
            status_code: response
                .get("status")
                .and_then(Value::as_u64)
                .and_then(|status| u16::try_from(status).ok())
                .unwrap_or(200),
            headers: read_pairs(response.get("headers"))
                .into_iter()
                .map(|pair| ExampleResponseHeader {
                    name: pair.name,
                    value: pair.value,
                    enabled: pair.enabled,
                })
                .collect(),
            body: response
                .pointer("/body/data")
                .map(value_text)
                .unwrap_or_default(),
            language: match text_or(response.pointer("/body/type"), "text") {
                "json" => RawBodyLanguage::Json,
                "xml" => RawBodyLanguage::Xml,
                "html" => RawBodyLanguage::Html,
                _ => RawBodyLanguage::Text,
            },
        },
    }
}

/// The files of a folder as a single document, or `None` when it has no root
/// file of this format.
pub(super) fn read_directory(files: &[BrunoFile]) -> Result<Option<Value>, CollectionImportError> {
    let Some(root) = files.iter().find(|file| {
        matches!(
            file.relative_path.as_str(),
            "opencollection.yml" | "opencollection.yaml"
        )
    }) else {
        return Ok(None);
    };
    let mut root = parse_yaml(root)?;
    let object = root.as_object_mut().ok_or_else(|| {
        CollectionImportError::Invalid("documento YAML raiz deve ser um objeto".into())
    })?;
    array_in(object, "items")?.extend(directory_items("", files, 0)?);

    let mut environments = Vec::new();
    for file in files.iter().filter(|file| is_yaml(file)) {
        let (folder, name) = file.location();
        if folder == "environments" {
            let mut environment = parse_yaml(file)?;
            if environment.get("name").is_none()
                && let Some(object) = environment.as_object_mut()
            {
                object.insert("name".into(), Value::String(file_stem(name).into()));
            }
            environments.push(environment);
        }
    }
    if !environments.is_empty() {
        let config = object
            .entry("config")
            .or_insert_with(|| Value::Object(Map::new()))
            .as_object_mut()
            .ok_or_else(|| CollectionImportError::Invalid("config deve ser um objeto".into()))?;
        array_in(config, "environments")?.extend(environments);
    }
    Ok(Some(root))
}

fn array_in<'a>(
    object: &'a mut Map<String, Value>,
    key: &str,
) -> Result<&'a mut Vec<Value>, CollectionImportError> {
    object
        .entry(key)
        .or_insert_with(|| Value::Array(Vec::new()))
        .as_array_mut()
        .ok_or_else(|| CollectionImportError::Invalid(format!("{key} deve ser uma lista")))
}

fn directory_items(
    prefix: &str,
    files: &[BrunoFile],
    depth: usize,
) -> Result<Vec<Value>, CollectionImportError> {
    check_depth(depth)?;
    let mut items = Vec::new();
    for file in files.iter().filter(|file| is_yaml(file)) {
        let (folder, name) = file.location();
        if folder != prefix || matches!(file_stem(name), "opencollection" | "folder") {
            continue;
        }
        let mut item = parse_yaml(file)?;
        let is_item = DETAILS
            .iter()
            .chain(&["request", "method", "items", "info"])
            .any(|key| item.get(key).is_some());
        if is_item {
            name_item(&mut item, file_stem(name));
            items.push(item);
        }
    }
    for child in child_folders(prefix, files) {
        let path = if prefix.is_empty() {
            child.to_string()
        } else {
            format!("{prefix}/{child}")
        };
        let metadata = files.iter().find(|file| {
            let (folder, name) = file.location();
            is_yaml(file) && folder == path && file_stem(name) == "folder"
        });
        let mut folder = metadata
            .map(parse_yaml)
            .transpose()?
            .unwrap_or_else(|| Value::Object(Map::new()));
        name_item(&mut folder, child);
        let object = folder.as_object_mut().ok_or_else(|| {
            CollectionImportError::Invalid("folder.yml deve ser um objeto".into())
        })?;
        array_in(object, "items")?.extend(directory_items(&path, files, depth + 1)?);
        items.push(folder);
    }
    Ok(items)
}

fn parse_yaml(file: &BrunoFile) -> Result<Value, CollectionImportError> {
    yaml_serde::from_str(&file.content)
        .map_err(|error| CollectionImportError::Invalid(format!("{}: {error}", file.relative_path)))
}

/// The name in the file takes precedence over the name of the file.
fn name_item(item: &mut Value, fallback: &str) {
    if item.pointer("/info/name").is_none()
        && let Some(object) = item.as_object_mut()
    {
        object.entry("name").or_insert_with(|| fallback.into());
    }
}

fn is_yaml(file: &BrunoFile) -> bool {
    file.relative_path.ends_with(".yml") || file.relative_path.ends_with(".yaml")
}

fn file_stem(name: &str) -> &str {
    name.strip_suffix(".yaml")
        .or_else(|| name.strip_suffix(".yml"))
        .unwrap_or(name)
}
