//! Insomnia exports: v4 (a flat list of resources) and v5 (a tree). Both are
//! read into the same nodes and mapped once.

use std::collections::{HashMap, HashSet};

use alcy_domain::{
    ApiDocsSourceKind, BodyPayload, Collection, Environment, EnvironmentVariable, Folder,
    FormDataField, FormDataFieldValue, GrpcCall, HeaderEntry, PostScriptOrder, ProtocolId, Request,
    RequestDocument, RouteParameter, SavedRequest, WebSocketMessageFormat,
};
use serde_json::Value;

use crate::auth::{AuthScope, ImportedAuth};
use crate::docs::ParameterFields;
use crate::script_translation::ScriptDialect;
use crate::session::{ImportSession, ImportWarningCode, ScriptOwner};
use crate::support::{
    append_query_values, build_request, check_depth, ensure_content_type, http_method,
    is_websocket_url, json_text, map_headers, merge_headers, merge_variables, non_empty,
    normalize_templates, pairs_fields, pairs_text, raw_language_from_mime, required_text, text_or,
    unique_name, value_text, variables_from_object, websocket_request,
};
use crate::{
    CollectionImportError, FALLBACK_COLLECTION_NAME, FALLBACK_FOLDER_NAME, FALLBACK_REQUEST_NAME,
    ImportedCollectionData,
};

const TREE_PREFIXES: [&str; 3] = [
    "collection.insomnia.rest/",
    "spec.insomnia.rest/",
    "environment.insomnia.rest/",
];

/// `None` when `value` is not from Insomnia.
pub(crate) fn parse(
    value: &Value,
) -> Option<Result<ImportedCollectionData, CollectionImportError>> {
    if value.get("__export_format").and_then(Value::as_u64) == Some(4)
        && let Some(resources) = value.get("resources").and_then(Value::as_array)
    {
        return Some(map_flat(resources));
    }
    let format = value.get("type").and_then(Value::as_str)?;
    let version = TREE_PREFIXES
        .iter()
        .find_map(|prefix| format.strip_prefix(prefix))?;
    Some(if version == "5.0" {
        map_tree(value)
    } else {
        Err(CollectionImportError::UnsupportedVersion(
            format.to_string(),
        ))
    })
}

fn session() -> ImportSession {
    ImportSession::new(ApiDocsSourceKind::Insomnia, ScriptDialect::Insomnia)
}

/// A folder or request, and what is inside it.
struct Node<'a> {
    value: &'a Value,
    children: Option<Vec<Node<'a>>>,
    /// First saved message of a WebSocket request, only in v4.
    payload: Option<&'a Value>,
}

/// What requests take from the folders around them.
#[derive(Clone, Default)]
struct Inherited {
    auth: AuthScope,
    headers: Vec<HeaderEntry>,
}

fn sort_key(value: &Value) -> f64 {
    value
        .get("metaSortKey")
        .or_else(|| value.pointer("/meta/sortKey"))
        .and_then(Value::as_f64)
        .unwrap_or(0.0)
}

fn map_tree(value: &Value) -> Result<ImportedCollectionData, CollectionImportError> {
    fn nodes(items: &[Value], depth: usize) -> Result<Vec<Node<'_>>, CollectionImportError> {
        check_depth(depth)?;
        items
            .iter()
            .map(|value| {
                let children = value
                    .get("children")
                    .and_then(Value::as_array)
                    .map(|children| nodes(children, depth + 1))
                    .transpose()?;
                Ok(Node {
                    value,
                    children,
                    payload: None,
                })
            })
            .collect()
    }

    let mut session = session();
    let environments = map_environments(
        value.get("environments"),
        &|root| {
            let children = root.get("subEnvironments").and_then(Value::as_array);
            children.into_iter().flatten().collect()
        },
        &mut HashSet::new(),
        &mut session,
    )?;
    let Some(items) = value.get("collection").and_then(Value::as_array) else {
        // A file with only environments, or an API spec without requests.
        if environments.is_empty() {
            return Err(CollectionImportError::Invalid(
                "campo 'collection' ausente".to_string(),
            ));
        }
        return Ok(session.finish(Vec::new(), environments));
    };
    let name = text_or(value.get("name"), FALLBACK_COLLECTION_NAME).to_string();
    let collection = map_collection(value, name, nodes(items, 0)?, &mut session)?;
    Ok(session.finish(vec![collection], environments))
}

fn map_flat(resources: &[Value]) -> Result<ImportedCollectionData, CollectionImportError> {
    fn kind(value: &Value) -> &str {
        text_or(value.get("_type"), "")
    }

    fn nodes<'a>(
        by_parent: &HashMap<&'a str, Vec<&'a Value>>,
        parent: &str,
        visited: &mut HashSet<&'a str>,
        depth: usize,
    ) -> Result<Vec<Node<'a>>, CollectionImportError> {
        check_depth(depth)?;
        let mut result = Vec::new();
        for value in by_parent.get(parent).into_iter().flatten().copied() {
            let id = value.get("_id").and_then(Value::as_str);
            match kind(value) {
                "request_group" => {
                    let id = id.ok_or_else(|| {
                        CollectionImportError::Invalid("pasta sem identificador".to_string())
                    })?;
                    if !visited.insert(id) {
                        return Err(CollectionImportError::Invalid(
                            "identificador de pasta duplicado".to_string(),
                        ));
                    }
                    result.push(Node {
                        value,
                        children: Some(nodes(by_parent, id, visited, depth + 1)?),
                        payload: None,
                    });
                }
                kind if kind.ends_with("request") => result.push(Node {
                    value,
                    children: None,
                    payload: id
                        .and_then(|id| by_parent.get(id))
                        .into_iter()
                        .flatten()
                        .find(|child| {
                            child.get("_type").and_then(Value::as_str) == Some("websocket_payload")
                        })
                        .copied(),
                }),
                _ => {}
            }
        }
        Ok(result)
    }

    let mut by_parent: HashMap<&str, Vec<&Value>> = HashMap::new();
    for resource in resources {
        if let Some(parent) = resource.get("parentId").and_then(Value::as_str) {
            by_parent.entry(parent).or_default().push(resource);
        }
    }
    for siblings in by_parent.values_mut() {
        siblings.sort_by(|a, b| sort_key(a).total_cmp(&sort_key(b)));
    }

    let mut session = session();
    let mut names = HashSet::new();
    let mut environment_names = HashSet::new();
    let mut collections = Vec::new();
    let mut environments = Vec::new();
    for workspace in resources.iter().filter(|value| kind(value) == "workspace") {
        let id = required_text(workspace.get("_id"), "coleção sem identificador")?;
        let name = unique_name(
            text_or(workspace.get("name"), FALLBACK_COLLECTION_NAME),
            &mut names,
        );
        let items = nodes(&by_parent, &id, &mut HashSet::new(), 0)?;
        collections.push(map_collection(workspace, name, items, &mut session)?);
        let children = |parent: &str| -> Vec<&Value> {
            let children = by_parent.get(parent).into_iter().flatten().copied();
            children
                .filter(|value| kind(value) == "environment")
                .collect()
        };
        for base in children(&id) {
            environments.extend(map_environments(
                Some(base),
                &|base| children(text_or(base.get("_id"), "")),
                &mut environment_names,
                &mut session,
            )?);
        }
    }
    if collections.is_empty() {
        return Err(CollectionImportError::Invalid(
            "nenhuma coleção encontrada".to_string(),
        ));
    }
    Ok(session.finish(collections, environments))
}

fn map_collection(
    value: &Value,
    name: String,
    nodes: Vec<Node<'_>>,
    session: &mut ImportSession,
) -> Result<Collection, CollectionImportError> {
    session.enter(&name);
    let (authentication, auth) =
        map_auth(value.get("authentication"), session).into_scope(&AuthScope::default());
    let inherited = Inherited {
        auth,
        headers: map_headers(value.get("headers"), "name")?,
    };
    let scripts = session.scripts(
        ScriptOwner::Collection,
        script(value, "preRequest"),
        script(value, "afterResponse"),
    );
    let (folders, requests) = map_nodes(nodes, &inherited, session)?;
    session.leave();
    Ok(
        Collection::new(session.ids.next("collection"), name, folders, requests)?
            .with_authentication(authentication)
            .with_scripts(scripts, PostScriptOrder::OuterFirst),
    )
}

/// `preRequestScript` in v4, `scripts.preRequest` in v5.
fn script<'a>(value: &'a Value, phase: &str) -> &'a str {
    value
        .get(format!("{phase}Script"))
        .or_else(|| value.get("scripts").and_then(|scripts| scripts.get(phase)))
        .and_then(Value::as_str)
        .unwrap_or_default()
}

fn map_nodes(
    nodes: Vec<Node<'_>>,
    inherited: &Inherited,
    session: &mut ImportSession,
) -> Result<(Vec<Folder>, Vec<SavedRequest>), CollectionImportError> {
    let mut folders = Vec::new();
    let mut requests = Vec::new();
    let mut folder_names = HashSet::new();
    let mut request_names = HashSet::new();

    for node in nodes {
        let value = node.value;
        if let Some(children) = node.children {
            let name = unique_name(
                text_or(value.get("name"), FALLBACK_FOLDER_NAME),
                &mut folder_names,
            );
            session.enter(&name);
            let (authentication, auth) =
                map_auth(value.get("authentication"), session).into_scope(&inherited.auth);
            let scope = Inherited {
                auth,
                headers: merge_headers(
                    &inherited.headers,
                    map_headers(value.get("headers"), "name")?,
                ),
            };
            let scripts = session.scripts(
                ScriptOwner::Folder,
                script(value, "preRequest"),
                script(value, "afterResponse"),
            );
            let variables =
                session.variables(variables_from_object(value.get("environment"), false)?)?;
            let (child_folders, child_requests) = map_nodes(children, &scope, session)?;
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

        let label = text_or(value.get("name"), FALLBACK_REQUEST_NAME);
        let kind = request_kind(value);
        if let Kind::Other(protocol) = kind {
            session.skip(label, ImportWarningCode::SkippedProtocol, protocol);
            continue;
        }
        let method = text_or(value.get("method"), "GET");
        if matches!(kind, Kind::Http) && http_method(method).is_err() {
            session.skip(label, ImportWarningCode::UnsupportedMethod, method);
            continue;
        }
        let name = unique_name(label, &mut request_names);
        session.enter(&name);
        let mut saved = match kind {
            Kind::Grpc => map_grpc(value, &name, inherited, session)?,
            Kind::WebSocket => map_websocket(value, node.payload, &name, inherited, session)?,
            _ => map_http(value, method, &name, inherited, session)?,
        };
        saved.request = saved
            .request
            .with_route_parameters(route_parameters(value.get("pathParameters")));
        session.check_request(&mut saved);
        let scripts = session.scripts(
            ScriptOwner::Request,
            script(value, "preRequest"),
            script(value, "afterResponse"),
        );
        saved.request = saved
            .request
            .with_scripts(scripts.pre_request, scripts.post_response);
        session.leave();
        // Descriptions are in `description` in v4, `meta.description` in v5.
        requests.push(
            session.document(
                saved,
                value
                    .get("description")
                    .or_else(|| value.pointer("/meta/description")),
                ParameterFields {
                    query: value.get("parameters"),
                    headers: value.get("headers"),
                    path: value.get("pathParameters"),
                    name_key: "name",
                },
            ),
        );
    }
    Ok((folders, requests))
}

enum Kind<'a> {
    Http,
    Grpc,
    WebSocket,
    Other(&'a str),
}

/// Requests say what they are in `_type` in v4 and in the prefix of their id
/// in v5.
fn request_kind(value: &Value) -> Kind<'_> {
    let kind = text_or(value.get("_type"), "");
    let id = value
        .pointer("/meta/id")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let is_grpc = ["protoMethodName", "protoFileId", "reflectionApi"]
        .iter()
        .any(|field| value.get(field).is_some());
    let url = value.get("url").and_then(Value::as_str).unwrap_or_default();
    if kind == "grpc_request" || id.starts_with("greq_") || is_grpc {
        Kind::Grpc
    } else if kind == "websocket_request"
        || id.starts_with("ws-req_")
        || (value.get("method").is_none() && is_websocket_url(url))
    {
        Kind::WebSocket
    } else if kind == "socketio_request" || id.starts_with("socketio-req_") {
        Kind::Other("Socket.IO")
    } else if kind == "mcp_request" || id.starts_with("mcp-req_") {
        Kind::Other("MCP")
    } else if matches!(kind, "" | "request" | "graphql_request") {
        Kind::Http
    } else {
        Kind::Other(kind)
    }
}

fn route_parameters(value: Option<&Value>) -> Vec<RouteParameter> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|parameter| {
            Some(RouteParameter {
                name: non_empty(parameter.get("name").and_then(Value::as_str))?.to_string(),
                value: normalize_templates(
                    &parameter.get("value").map(value_text).unwrap_or_default(),
                ),
            })
        })
        .collect()
}

fn map_http(
    request: &Value,
    method: &str,
    name: &str,
    inherited: &Inherited,
    session: &mut ImportSession,
) -> Result<SavedRequest, CollectionImportError> {
    let mut url = text_or(request.get("url"), "").to_string();
    append_query_values(&mut url, request.get("parameters"), "name");
    let mut headers = merge_headers(
        &inherited.headers,
        map_headers(request.get("headers"), "name")?,
    );
    let authentication =
        map_auth(request.get("authentication"), session).into_request(&inherited.auth, &mut url);
    let (protocol, body, variables, payload) =
        map_body(request.get("body"), &mut headers, session)?;
    build_request(
        &mut session.ids,
        name,
        Some(method),
        url,
        headers,
        authentication,
        protocol,
        body,
        variables,
        payload,
    )
}

/// A WebSocket request; `payload` becomes the composer message.
fn map_websocket(
    request: &Value,
    payload: Option<&Value>,
    name: &str,
    inherited: &Inherited,
    session: &mut ImportSession,
) -> Result<SavedRequest, CollectionImportError> {
    let mut url = text_or(request.get("url"), "").to_string();
    append_query_values(&mut url, request.get("parameters"), "name");
    let headers = merge_headers(
        &inherited.headers,
        map_headers(request.get("headers"), "name")?,
    );
    let authentication =
        map_auth(request.get("authentication"), session).into_request(&inherited.auth, &mut url);
    let message = payload
        .and_then(|payload| payload.get("value"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let is_json = payload
        .and_then(|payload| payload.get("mode"))
        .and_then(Value::as_str)
        .is_some_and(|mode| mode.contains("json"));
    let format = if is_json {
        WebSocketMessageFormat::Json
    } else {
        WebSocketMessageFormat::Text
    };
    websocket_request(
        &mut session.ids,
        name,
        url,
        headers,
        authentication,
        message,
        format,
        Vec::new(),
    )
}

/// The export has the text of the `.proto` files but no path to them, so the
/// schema starts from reflection.
fn map_grpc(
    request: &Value,
    name: &str,
    inherited: &Inherited,
    session: &mut ImportSession,
) -> Result<SavedRequest, CollectionImportError> {
    let has_proto = non_empty(request.get("protoFileId").and_then(Value::as_str)).is_some();
    let reflects = request
        .pointer("/reflectionApi/enabled")
        .and_then(Value::as_bool)
        == Some(true);
    if has_proto && !reflects {
        session.warn(ImportWarningCode::MissingProto, "");
    }
    let mut url = text_or(request.get("url"), "").to_string();
    let authentication =
        map_auth(request.get("authentication"), session).into_request(&inherited.auth, &mut url);
    let headers = merge_headers(
        &inherited.headers,
        map_headers(request.get("metadata"), "name")?,
    );
    let message = request
        .pointer("/body/text")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let (service, method) = text_or(request.get("protoMethodName"), "")
        .trim_start_matches('/')
        .split_once('/')
        .unwrap_or_default();
    let request = Request::new(
        alcy_domain::Endpoint::saved(normalize_templates(&url)),
        RequestDocument::new(ProtocolId::Grpc, normalize_templates(message)),
        String::new(),
        headers,
        authentication,
    )
    .with_grpc(GrpcCall {
        service: service.to_string(),
        method: method.to_string(),
        ..GrpcCall::default()
    });
    Ok(SavedRequest::new(
        session.ids.next("request"),
        name,
        request,
    )?)
}

/// A base environment and the ones derived from it, which carry its values.
fn map_environments<'a>(
    base: Option<&'a Value>,
    children: &dyn Fn(&'a Value) -> Vec<&'a Value>,
    names: &mut HashSet<String>,
    session: &mut ImportSession,
) -> Result<Vec<Environment>, CollectionImportError> {
    let Some(base) = base.filter(|base| base.is_object()) else {
        return Ok(Vec::new());
    };
    let variables = |value: &Value| {
        let private = value
            .get("isPrivate")
            .or_else(|| value.pointer("/meta/isPrivate"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        variables_from_object(value.get("data"), private)
    };
    let mut environments = Vec::new();
    let mut push = |value: &Value,
                    fallback: &str,
                    variables: Vec<EnvironmentVariable>|
     -> Result<(), CollectionImportError> {
        if !variables.is_empty() {
            let name = unique_name(text_or(value.get("name"), fallback), names);
            session.enter(&name);
            let variables = session.variables(variables)?;
            session.leave();
            environments.push(Environment::new(
                session.ids.next("environment"),
                name,
                variables,
            )?);
        }
        Ok(())
    };
    let base_variables = variables(base)?;
    push(base, "Base Environment", base_variables.clone())?;
    for child in children(base) {
        push(
            child,
            "Imported Environment",
            merge_variables(base_variables.clone(), variables(child)?),
        )?;
    }
    Ok(environments)
}

type Body = (ProtocolId, String, String, BodyPayload);

fn map_body(
    body: Option<&Value>,
    headers: &mut Vec<HeaderEntry>,
    session: &mut ImportSession,
) -> Result<Body, CollectionImportError> {
    let rest = |text, payload| Ok((ProtocolId::Rest, text, String::new(), payload));
    let Some(body) = body else {
        return rest(String::new(), BodyPayload::None);
    };
    let mime = text_or(body.get("mimeType"), "");
    let text = body.get("text").and_then(Value::as_str).unwrap_or_default();
    if mime == "application/graphql" {
        if let Ok(value) = serde_json::from_str::<Value>(text)
            && let Some(query) = value.get("query").and_then(Value::as_str)
        {
            return Ok((
                ProtocolId::GraphQl,
                query.to_string(),
                json_text(value.get("variables"), "{}")?,
                BodyPayload::None,
            ));
        }
        return Ok((
            ProtocolId::GraphQl,
            text.to_string(),
            "{}".to_string(),
            BodyPayload::None,
        ));
    }
    if mime.starts_with("multipart/") {
        let fields = form_data_fields(body.get("params"), session);
        return rest(String::new(), BodyPayload::FormData(fields));
    }
    if let Some(path) = non_empty(body.get("fileName").and_then(Value::as_str)) {
        let file_path = path.to_string();
        return rest(String::new(), BodyPayload::Binary { file_path });
    }
    if text.is_empty() {
        let fields = pairs_fields(body.get("params"), "name");
        if fields.is_empty() {
            return rest(String::new(), BodyPayload::None);
        }
        if !mime.is_empty() {
            ensure_content_type(headers, mime)?;
        }
        let encoded = pairs_text(body.get("params"), "name");
        return rest(encoded, BodyPayload::UrlEncoded(fields));
    }
    if !mime.is_empty() {
        ensure_content_type(headers, mime)?;
    }
    rest(
        text.to_string(),
        BodyPayload::Raw {
            language: raw_language_from_mime(mime),
        },
    )
}

fn form_data_fields(value: Option<&Value>, session: &mut ImportSession) -> Vec<FormDataField> {
    let mut fields = Vec::new();
    for field in value.and_then(Value::as_array).into_iter().flatten() {
        let Some(name) = non_empty(field.get("name").and_then(Value::as_str)) else {
            continue;
        };
        let value = if field.get("type").and_then(Value::as_str) == Some("file") {
            let file_path = text_or(field.get("fileName"), "").to_string();
            if file_path.is_empty() {
                session.warn(ImportWarningCode::SkippedFile, name);
            }
            FormDataFieldValue::File { file_path }
        } else {
            let text = field.get("value").map(value_text).unwrap_or_default();
            FormDataFieldValue::Text(normalize_templates(&text))
        };
        fields.push(FormDataField {
            name: normalize_templates(name),
            enabled: field.get("disabled").and_then(Value::as_bool) != Some(true),
            value,
        });
    }
    fields
}

fn map_auth(auth: Option<&Value>, session: &mut ImportSession) -> ImportedAuth {
    let Some(auth) = auth.filter(|auth| auth.is_object()) else {
        return ImportedAuth::Inherit;
    };
    if auth.get("disabled").and_then(Value::as_bool) == Some(true) {
        return ImportedAuth::Own(alcy_domain::Authentication::None);
    }
    session.auth(text_or(auth.get("type"), ""), &|names: &[&str]| {
        names.iter().find_map(|name| auth.get(name)).map(value_text)
    })
}

#[cfg(test)]
mod tests;
