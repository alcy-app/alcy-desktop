//! Bruno collections: folders of `.bru` files, and OpenCollection in a folder
//! of YAML files or in a single one. The three are read into the same model
//! and mapped once.

mod assertions;
mod bru_syntax;
mod directory;
mod open_collection;

use std::collections::HashSet;

use alcy_domain::{
    ApiDocsSourceKind, BodyPayload, Collection, Environment, EnvironmentVariable, ExampleResponse,
    Folder, FormDataField, FormDataFieldValue, GrpcCall, HeaderEntry, PostScriptOrder, ProtocolId,
    RawBodyLanguage, Request, RequestDocument, RequestExample, RouteParameter, SavedRequest,
    ScopeScripts, UrlEncodedField, WebSocketMessageFormat,
};
use serde_json::Value;

use crate::auth::{AuthScope, ImportedAuth};
use crate::docs::ParameterFields;
use crate::script_translation::{ScriptDialect, join_scripts};
use crate::session::{ImportSession, ImportWarningCode, ScriptOwner, ScriptPhase};
use crate::support::{
    append_query, build_request, ensure_content_type, http_method, merge_headers,
    normalize_templates, single_line, unique_name, upsert_variable, websocket_request,
};
use crate::{CollectionImportError, ImportedCollectionData};
use bru_syntax::Pair;

pub use directory::{BrunoFile, parse_bruno_directory};
pub(crate) use open_collection::parse as parse_open_collection;

/// What a collection, a folder and a request have in common.
#[derive(Default)]
struct Scope {
    name: String,
    /// Position chosen by the person among its siblings.
    sequence: Option<i64>,
    headers: Vec<Pair>,
    auth: Option<Auth>,
    variables: Vec<Pair>,
    /// Variables whose value comes from the response.
    captures: Vec<Pair>,
    pre_request: String,
    post_response: String,
    tests: String,
    assertions: Vec<Pair>,
    /// Kinds of script, or other parts, that Alcy does not have.
    skipped: Vec<(ImportWarningCode, String)>,
    documentation: Documentation,
}

#[derive(Clone, Default)]
struct Auth {
    kind: String,
    fields: Vec<(String, String)>,
}

#[derive(Default)]
struct Documentation {
    description: Value,
    query: Value,
    path: Value,
    headers: Value,
}

#[derive(Default)]
struct Directory {
    scope: Scope,
    folders: Vec<Directory>,
    requests: Vec<Item>,
}

struct Item {
    scope: Scope,
    kind: Kind,
    url: String,
    query: Vec<Pair>,
    path: Vec<Pair>,
    body: Body,
    examples: Vec<Example>,
}

impl Item {
    fn new(scope: Scope, kind: Kind) -> Self {
        Self {
            scope,
            kind,
            url: String::new(),
            query: Vec::new(),
            path: Vec::new(),
            body: Body::None,
            examples: Vec::new(),
        }
    }
}

enum Kind {
    /// The HTTP method.
    Http(String),
    Grpc {
        method: String,
        has_proto: bool,
    },
    WebSocket,
    Other(String),
}

#[derive(Default)]
enum Body {
    #[default]
    None,
    Raw {
        language: RawBodyLanguage,
        content_type: &'static str,
        text: String,
    },
    GraphQl {
        query: String,
        variables: String,
    },
    UrlEncoded(Vec<Pair>),
    Multipart(Vec<FormDataField>),
    File(String),
    /// Message of a gRPC or WebSocket request.
    Message {
        is_json: bool,
        text: String,
    },
    Unsupported(String),
}

impl Body {
    fn raw(kind: &str, text: String) -> Self {
        let (language, content_type) = match kind {
            "json" => (RawBodyLanguage::Json, "application/json"),
            "xml" => (RawBodyLanguage::Xml, "application/xml"),
            "sparql" => (RawBodyLanguage::Text, "application/sparql-query"),
            _ => (RawBodyLanguage::Text, "text/plain"),
        };
        Self::Raw {
            language,
            content_type,
            text,
        }
    }
}

struct Example {
    item: Item,
    response: ExampleResponse,
}

struct ImportedEnvironment {
    name: String,
    variables: Vec<(Pair, bool)>,
}

/// What requests take from the collection and the folders around them.
#[derive(Clone, Default)]
struct Inherited {
    auth: AuthScope,
    headers: Vec<HeaderEntry>,
}

fn map(
    mut root: Directory,
    environments: Vec<ImportedEnvironment>,
    order: PostScriptOrder,
) -> Result<ImportedCollectionData, CollectionImportError> {
    let mut session = ImportSession::new(ApiDocsSourceKind::Bruno, ScriptDialect::Bruno);
    session.enter(&root.scope.name);
    let (authentication, auth) =
        map_auth(root.scope.auth.take(), &mut session).into_scope(&AuthScope::default());
    let inherited = Inherited {
        auth,
        headers: headers(&root.scope.headers)?,
    };
    let scripts = map_scripts(ScriptOwner::Collection, &root.scope, &mut session);
    let variables = local_variables(&root.scope, &mut session)?;
    let (folders, requests) = map_items(root.folders, root.requests, &inherited, &mut session)?;
    session.leave();
    let collection = Collection::new(
        session.ids.next("collection"),
        root.scope.name,
        folders,
        requests,
    )?
    .with_authentication(authentication)
    .with_scripts(scripts, order)
    .with_variables(variables)?;

    let mut mapped = Vec::new();
    let mut names = HashSet::new();
    for environment in environments {
        let mut variables = Vec::new();
        for (pair, secret) in environment.variables {
            if pair.enabled && !pair.name.trim().is_empty() {
                upsert_variable(
                    &mut variables,
                    EnvironmentVariable::new(
                        pair.name.trim(),
                        normalize_templates(&pair.value),
                        secret,
                    )?,
                );
            }
        }
        if !variables.is_empty() {
            mapped.push(Environment::new(
                session.ids.next("environment"),
                unique_name(&environment.name, &mut names),
                variables,
            )?);
        }
    }
    Ok(session.finish(vec![collection], mapped))
}

fn map_items(
    mut folders: Vec<Directory>,
    mut requests: Vec<Item>,
    inherited: &Inherited,
    session: &mut ImportSession,
) -> Result<(Vec<Folder>, Vec<SavedRequest>), CollectionImportError> {
    let position = |scope: &Scope| scope.sequence.unwrap_or(i64::MAX);
    folders.sort_by_key(|folder| position(&folder.scope));
    requests.sort_by_key(|request| position(&request.scope));

    let mut mapped_folders = Vec::new();
    let mut names = HashSet::new();
    for mut folder in folders {
        let name = unique_name(&folder.scope.name, &mut names);
        session.enter(&name);
        // A folder without authentication, even an explicit "none", passes
        // on what is above it.
        let auth = folder.scope.auth.take().filter(|auth| auth.kind != "none");
        let (authentication, auth) = map_auth(auth, session).into_scope(&inherited.auth);
        let scope = Inherited {
            auth,
            headers: merge_headers(&inherited.headers, headers(&folder.scope.headers)?),
        };
        let scripts = map_scripts(ScriptOwner::Folder, &folder.scope, session);
        let variables = local_variables(&folder.scope, session)?;
        let (children, requests) = map_items(folder.folders, folder.requests, &scope, session)?;
        session.leave();
        mapped_folders.push(
            Folder::new(session.ids.next("folder"), name, children, requests)?
                .with_authentication(authentication)
                .with_scripts(scripts)
                .with_variables(variables)?,
        );
    }

    let mut mapped = Vec::new();
    let mut names = HashSet::new();
    for mut item in requests {
        match &item.kind {
            Kind::Other(kind) => {
                session.skip(&item.scope.name, ImportWarningCode::SkippedProtocol, kind);
                continue;
            }
            Kind::Http(method) if http_method(method).is_err() => {
                session.skip(
                    &item.scope.name,
                    ImportWarningCode::UnsupportedMethod,
                    method,
                );
                continue;
            }
            _ => {}
        }
        let name = unique_name(&item.scope.name, &mut names);
        session.enter(&name);
        let examples = std::mem::take(&mut item.examples);
        let scope = std::mem::take(&mut item.scope);
        let mut saved = map_request(&name, item, &scope, inherited, session)?;
        let scripts = map_scripts(ScriptOwner::Request, &scope, session);
        saved.request = saved
            .request
            .with_scripts(scripts.pre_request, scripts.post_response);
        let mut example_names = HashSet::new();
        let mut mapped_examples = Vec::new();
        for example in examples {
            let mut item = example.item;
            let scope = std::mem::take(&mut item.scope);
            let name = unique_name(&scope.name, &mut example_names);
            let mut request = map_request(&name, item, &scope, &Inherited::default(), session)?;
            request.request.authentication = saved.request.authentication.clone();
            mapped_examples.push(RequestExample {
                request,
                response: example.response,
            });
        }
        session.leave();
        let docs = &scope.documentation;
        mapped.push(session.document(
            saved.with_examples(mapped_examples),
            Some(&docs.description),
            ParameterFields {
                query: Some(&docs.query),
                headers: Some(&docs.headers),
                path: Some(&docs.path),
                name_key: "name",
            },
        ));
    }
    Ok((mapped_folders, mapped))
}

/// `item` without its scope, which comes apart.
fn map_request(
    name: &str,
    item: Item,
    scope: &Scope,
    inherited: &Inherited,
    session: &mut ImportSession,
) -> Result<SavedRequest, CollectionImportError> {
    let mut url = item.url;
    // The address already has the query it is sent with; the list repeats it.
    if !url.contains('?') {
        for pair in item.query.iter().filter(|pair| pair.enabled) {
            append_query(&mut url, &pair.name, &pair.value);
        }
    }
    let mut headers = merge_headers(&inherited.headers, headers(&scope.headers)?);
    // Unlike in folders, a request says when it inherits.
    let auth = scope.auth.clone().unwrap_or_else(|| Auth {
        kind: "none".to_string(),
        fields: Vec::new(),
    });
    let authentication = map_auth(Some(auth), session).into_request(&inherited.auth, &mut url);

    let mut saved = match item.kind {
        Kind::WebSocket => {
            let (is_json, message) = match item.body {
                Body::Message { is_json, text } => (is_json, text),
                _ => (false, String::new()),
            };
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
            )?
        }
        Kind::Grpc { method, has_proto } => {
            if has_proto {
                session.warn(ImportWarningCode::MissingProto, "");
            }
            let message = match item.body {
                Body::Message { text, .. } => text,
                _ => String::new(),
            };
            let (service, method) = method
                .trim_start_matches('/')
                .split_once('/')
                .unwrap_or_default();
            let request = Request::new(
                alcy_domain::Endpoint::saved(normalize_templates(&url)),
                RequestDocument::new(ProtocolId::Grpc, normalize_templates(&message)),
                String::new(),
                headers,
                authentication,
            )
            .with_grpc(GrpcCall {
                service: service.to_string(),
                method: method.to_string(),
                ..GrpcCall::default()
            });
            SavedRequest::new(session.ids.next("request"), name, request)?
        }
        Kind::Http(method) | Kind::Other(method) => {
            let (protocol, body, variables, payload) = map_body(item.body, &mut headers, session)?;
            build_request(
                &mut session.ids,
                name,
                Some(&method),
                url,
                headers,
                authentication,
                protocol,
                body,
                variables,
                payload,
            )?
        }
    };
    saved.request = saved.request.with_route_parameters(
        item.path
            .iter()
            .map(|pair| RouteParameter {
                name: pair.name.clone(),
                value: normalize_templates(&pair.value),
            })
            .collect(),
    );
    session.check_request(&mut saved);
    Ok(saved)
}

fn map_body(
    body: Body,
    headers: &mut Vec<HeaderEntry>,
    session: &mut ImportSession,
) -> Result<(ProtocolId, String, String, BodyPayload), CollectionImportError> {
    let rest = |text, payload| Ok((ProtocolId::Rest, text, String::new(), payload));
    match body {
        Body::None | Body::Message { .. } => rest(String::new(), BodyPayload::None),
        Body::Raw {
            language,
            content_type,
            text,
        } => {
            ensure_content_type(headers, content_type)?;
            rest(text, BodyPayload::Raw { language })
        }
        Body::GraphQl { query, variables } => {
            let variables = if variables.trim().is_empty() {
                "{}".to_string()
            } else {
                variables
            };
            Ok((ProtocolId::GraphQl, query, variables, BodyPayload::None))
        }
        Body::UrlEncoded(pairs) => {
            ensure_content_type(headers, "application/x-www-form-urlencoded")?;
            let text = pairs
                .iter()
                .filter(|pair| pair.enabled)
                .map(|pair| format!("{}={}", pair.name, pair.value))
                .collect::<Vec<_>>()
                .join("&");
            let fields = pairs
                .into_iter()
                .map(|pair| UrlEncodedField {
                    name: normalize_templates(&pair.name),
                    value: normalize_templates(&pair.value),
                    enabled: pair.enabled,
                })
                .collect();
            rest(text, BodyPayload::UrlEncoded(fields))
        }
        Body::Multipart(fields) => rest(String::new(), BodyPayload::FormData(fields)),
        Body::File(file_path) => rest(String::new(), BodyPayload::Binary { file_path }),
        Body::Unsupported(kind) => {
            session.warn(ImportWarningCode::UnsupportedBody, kind);
            rest(String::new(), BodyPayload::None)
        }
    }
}

fn map_auth(auth: Option<Auth>, session: &mut ImportSession) -> ImportedAuth {
    let Some(auth) = auth else {
        return ImportedAuth::Inherit;
    };
    session.auth(&auth.kind, &|names: &[&str]| {
        names.iter().find_map(|name| {
            auth.fields
                .iter()
                .find(|(field, _)| field == name)
                .map(|(_, value)| value.clone())
        })
    })
}

/// The scripts of a scope, with the parts that only act like one: variables of
/// a request, variables taken from the response and assertions.
fn map_scripts(owner: ScriptOwner, scope: &Scope, session: &mut ImportSession) -> ScopeScripts {
    for (code, detail) in &scope.skipped {
        session.warn(*code, detail.clone());
    }
    let own_variables: &[Pair] = match owner {
        ScriptOwner::Request => &scope.variables,
        _ => &[],
    };
    let pre = [
        (
            listing("vars:pre-request", own_variables),
            assertions::request_variables(own_variables),
        ),
        (scope.pre_request.clone(), scope.pre_request.clone()),
    ];
    let post = [
        (
            listing("vars:post-response", &scope.captures),
            assertions::captures(&scope.captures),
        ),
        (scope.post_response.clone(), scope.post_response.clone()),
        (
            listing("assert", &scope.assertions),
            assertions::tests(&scope.assertions),
        ),
        (scope.tests.clone(), scope.tests.clone()),
    ];
    let mut convert = |phase, parts: &[(String, String)]| {
        let used = parts.iter().filter(|(_, source)| !source.trim().is_empty());
        let (originals, sources): (Vec<&str>, Vec<&str>) = used
            .map(|(original, source)| (original.as_str(), source.as_str()))
            .unzip();
        session.script_from(
            owner,
            phase,
            &originals.join("\n\n"),
            &join_scripts(&sources),
        )
    };
    ScopeScripts {
        pre_request: convert(ScriptPhase::PreRequest, &pre),
        post_response: convert(ScriptPhase::PostResponse, &post),
    }
}

/// How the pairs look in the source, for the review.
fn listing(label: &str, pairs: &[Pair]) -> String {
    let lines: Vec<String> = pairs
        .iter()
        .filter(|pair| pair.enabled)
        .map(|pair| format!("  {}: {}", pair.name, pair.value))
        .collect();
    format!("{label} {{\n{}\n}}", lines.join("\n"))
}

fn local_variables(
    scope: &Scope,
    session: &mut ImportSession,
) -> Result<Vec<EnvironmentVariable>, CollectionImportError> {
    let mut variables = Vec::new();
    for pair in scope.variables.iter().filter(|pair| pair.enabled) {
        upsert_variable(
            &mut variables,
            EnvironmentVariable::new(&*pair.name, normalize_templates(&pair.value), false)?,
        );
    }
    session.variables(variables)
}

fn headers(pairs: &[Pair]) -> Result<Vec<HeaderEntry>, CollectionImportError> {
    pairs
        .iter()
        .filter(|pair| !pair.name.trim().is_empty())
        .map(|pair| {
            Ok(HeaderEntry::new(
                single_line(&pair.name).trim(),
                normalize_templates(&single_line(&pair.value)),
                pair.enabled,
            )?)
        })
        .collect()
}

/// One field per file, as Alcy keeps them.
fn file_fields(name: &str, enabled: bool, paths: Vec<String>) -> Vec<FormDataField> {
    let paths = if paths.is_empty() {
        vec![String::new()]
    } else {
        paths
    };
    paths
        .into_iter()
        .map(|file_path| FormDataField {
            name: normalize_templates(name),
            enabled,
            value: FormDataFieldValue::File { file_path },
        })
        .collect()
}

#[cfg(test)]
mod tests;
