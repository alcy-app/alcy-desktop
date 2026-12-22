//! A Bruno collection as a folder of files, read by the native adapter.

use std::collections::BTreeSet;

use alcy_domain::{FormDataField, FormDataFieldValue, PostScriptOrder};
use serde_json::Value;

use super::bru_syntax::{BruFile, Pair};
use super::{
    Auth, Body, Directory, Documentation, ImportedEnvironment, Item, Kind, Scope, file_fields,
    open_collection,
};
use crate::session::ImportWarningCode;
use crate::support::{check_depth, normalize_templates};
use crate::{CollectionImportError, ImportedCollectionData};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BrunoFile {
    pub relative_path: String,
    pub content: String,
}

impl BrunoFile {
    /// Folder and name of the file.
    pub(super) fn location(&self) -> (&str, &str) {
        self.relative_path
            .rsplit_once('/')
            .unwrap_or(("", &self.relative_path))
    }
}

/// Import a Bruno tree read by the native adapter. Validate relative paths
/// again to prevent traversal.
pub fn parse_bruno_directory(
    root_name: &str,
    files: &[BrunoFile],
) -> Result<ImportedCollectionData, CollectionImportError> {
    if files.iter().any(|file| {
        file.relative_path
            .split('/')
            .any(|part| part == ".." || part.is_empty())
    }) {
        return Err(CollectionImportError::Invalid(
            "caminho inválido na coleção Bruno".into(),
        ));
    }
    if let Some(root) = open_collection::read_directory(files)? {
        return open_collection::parse(&root);
    }

    let find = |path: &str| files.iter().find(|file| file.relative_path == path);
    let config = find("bruno.json")
        .and_then(|file| serde_json::from_str::<Value>(&file.content).ok())
        .unwrap_or_default();
    let name = config
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or(root_name);
    let order = if config.pointer("/scripts/flow").and_then(Value::as_str) == Some("sequential") {
        PostScriptOrder::OuterFirst
    } else {
        PostScriptOrder::InnerFirst
    };
    let mut root = read_directory("", files, 0)?;
    if let Some(file) = find("collection.bru") {
        root.scope = read_scope(&BruFile::parse(&file.content));
    }
    root.scope.name = name.to_string();

    let mut environments: Vec<ImportedEnvironment> = files
        .iter()
        .filter_map(|file| {
            let (folder, name) = file.location();
            let name = name.strip_suffix(".bru")?;
            (folder == "environments").then(|| {
                let source = BruFile::parse(&file.content);
                let variables = source.pairs("vars").into_iter().map(|pair| (pair, false));
                // Only the names of secrets are in the file.
                let secrets = source.names("vars:secret").into_iter();
                let typed = source.pairs("vars:secret").into_iter();
                ImportedEnvironment {
                    name: name.to_string(),
                    variables: if typed.len() > 0 {
                        variables.chain(typed.map(|pair| (pair, true))).collect()
                    } else {
                        variables.chain(secrets.map(|pair| (pair, true))).collect()
                    },
                }
            })
        })
        .collect();
    environments.sort_by(|a, b| a.name.cmp(&b.name));
    super::map(root, environments, order)
}

fn read_directory(
    prefix: &str,
    files: &[BrunoFile],
    depth: usize,
) -> Result<Directory, CollectionImportError> {
    check_depth(depth)?;
    let mut directory = Directory::default();
    let mut files_here: Vec<&BrunoFile> = files
        .iter()
        .filter(|file| file.location().0 == prefix)
        .collect();
    files_here.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    for file in files_here {
        match file.location().1.strip_suffix(".bru") {
            None | Some("collection") => {}
            Some("folder") => {
                directory.scope = read_scope(&BruFile::parse(&file.content));
            }
            Some(name) => directory
                .requests
                .extend(read_request(name, &BruFile::parse(&file.content))),
        }
    }
    for name in child_folders(prefix, files) {
        let path = if prefix.is_empty() {
            name.to_string()
        } else {
            format!("{prefix}/{name}")
        };
        let mut child = read_directory(&path, files, depth + 1)?;
        if child.scope.name.is_empty() {
            child.scope.name = name.to_string();
        }
        directory.folders.push(child);
    }
    Ok(directory)
}

/// Names of the folders directly inside `prefix`, in order.
pub(super) fn child_folders<'a>(prefix: &str, files: &'a [BrunoFile]) -> BTreeSet<&'a str> {
    files
        .iter()
        .filter_map(|file| {
            let rest = if prefix.is_empty() {
                file.relative_path.as_str()
            } else {
                file.relative_path.strip_prefix(prefix)?.strip_prefix('/')?
            };
            rest.split_once('/').map(|(child, _)| child)
        })
        .filter(|child| !(prefix.is_empty() && *child == "environments"))
        .collect()
}

/// Everything but the request itself.
fn read_scope(source: &BruFile<'_>) -> Scope {
    let text = |label: &str| source.text(label).unwrap_or_default();
    let skipped = ["script:hooks", "hooks", "script:grpc", "example"]
        .iter()
        .filter(|label| source.has(label))
        .map(|label| {
            let code = if *label == "example" {
                ImportWarningCode::SkippedExamples
            } else {
                ImportWarningCode::SkippedScriptEvent
            };
            (code, label.to_string())
        })
        .collect();
    Scope {
        name: source.field("meta", "name").unwrap_or_default(),
        sequence: source
            .field("meta", "seq")
            .and_then(|sequence| sequence.parse().ok()),
        headers: source.pairs("headers"),
        auth: source
            .field("auth", "mode")
            .map(|kind| read_auth(source, kind)),
        variables: source.pairs("vars:pre-request"),
        captures: source.pairs("vars:post-response"),
        pre_request: text("script:pre-request"),
        post_response: text("script:post-response"),
        tests: text("tests"),
        assertions: source.pairs("assert"),
        skipped,
        documentation: Documentation {
            description: source.text("docs").map(Value::from).unwrap_or_default(),
            ..Documentation::default()
        },
    }
}

fn read_auth(source: &BruFile<'_>, kind: String) -> Auth {
    Auth {
        fields: source
            .pairs(&format!("auth:{kind}"))
            .into_iter()
            .map(|pair| (pair.name, pair.value))
            .collect(),
        kind,
    }
}

const METHODS: [&str; 9] = [
    "get", "post", "put", "patch", "delete", "head", "options", "trace", "connect",
];

/// `None` for a file that is not a request.
fn read_request(file_name: &str, source: &BruFile<'_>) -> Option<Item> {
    let block = METHODS
        .iter()
        .copied()
        .chain(["http", "grpc", "ws"])
        .find(|label| source.has(label));
    let mut scope = read_scope(source);
    if scope.name.is_empty() {
        scope.name = file_name.to_string();
    }
    let Some(block) = block else {
        // Script and other auxiliary files have no address.
        let kind = source.field("meta", "type")?;
        return Some(Item::new(scope, Kind::Other(kind)));
    };
    let field = |name: &str| source.field(block, name);
    scope.auth = field("auth").map(|kind| read_auth(source, kind));
    let kind = match block {
        "grpc" => {
            scope.headers = source.pairs("metadata");
            Kind::Grpc {
                method: field("method").unwrap_or_default(),
                has_proto: field("protoPath").is_some(),
            }
        }
        "ws" => Kind::WebSocket,
        "http" => Kind::Http(field("method").unwrap_or_else(|| "GET".to_string())),
        method => Kind::Http(method.to_uppercase()),
    };
    let body = match block {
        "grpc" => message(source, "body:grpc"),
        "ws" => message(source, "body:ws"),
        _ => read_body(source, field("body").as_deref()),
    };
    Some(Item {
        url: field("url").unwrap_or_default(),
        query: source.pairs("params:query"),
        path: source.pairs("params:path"),
        body,
        ..Item::new(scope, kind)
    })
}

fn message(source: &BruFile<'_>, label: &str) -> Body {
    Body::Message {
        is_json: source
            .field(label, "type")
            .is_none_or(|kind| kind == "json"),
        text: source.field(label, "content").unwrap_or_default(),
    }
}

/// The body the request sends: the file keeps the others it was written with.
fn read_body(source: &BruFile<'_>, mode: Option<&str>) -> Body {
    let mode = mode.unwrap_or_else(|| {
        [
            ("body:json", "json"),
            ("body", "json"),
            ("body:text", "text"),
            ("body:xml", "xml"),
            ("body:sparql", "sparql"),
            ("body:graphql", "graphql"),
            ("body:form-urlencoded", "formUrlEncoded"),
            ("body:multipart-form", "multipartForm"),
            ("body:file", "file"),
        ]
        .iter()
        .find(|(label, _)| source.has(label))
        .map_or("none", |(_, mode)| mode)
    });
    let text = |label: &str| source.text(label).unwrap_or_default();
    match mode {
        "none" => Body::None,
        "json" => Body::raw(
            "json",
            source
                .text("body:json")
                .or_else(|| source.text("body"))
                .unwrap_or_default(),
        ),
        "text" | "xml" | "sparql" => Body::raw(mode, text(&format!("body:{mode}"))),
        "graphql" => Body::GraphQl {
            query: text("body:graphql"),
            variables: text("body:graphql:vars"),
        },
        "formUrlEncoded" => Body::UrlEncoded(source.pairs("body:form-urlencoded")),
        "multipartForm" => Body::Multipart(
            source
                .pairs("body:multipart-form")
                .into_iter()
                .flat_map(multipart_field)
                .collect(),
        ),
        "file" => {
            let files = source.pairs("body:file");
            files
                .iter()
                .find(|pair| pair.enabled)
                .or(files.first())
                .and_then(|pair| files_of(&pair.value))
                .and_then(|files| files.into_iter().next())
                .map_or(Body::None, Body::File)
        }
        mode => Body::Unsupported(mode.to_string()),
    }
}

fn multipart_field(pair: Pair) -> Vec<FormDataField> {
    if let Some(paths) = files_of(&pair.value) {
        return file_fields(&pair.name, pair.enabled, paths);
    }
    let value = match pair.value.rfind("@contentType(") {
        Some(at) if pair.value.ends_with(')') => pair.value[..at].trim_end(),
        _ => &pair.value,
    };
    vec![FormDataField {
        name: normalize_templates(&pair.name),
        enabled: pair.enabled,
        value: FormDataFieldValue::Text(normalize_templates(value)),
    }]
}

/// Paths of `@file(a|b)`.
fn files_of(value: &str) -> Option<Vec<String>> {
    let rest = value.strip_prefix("@file(")?;
    let paths = match rest.find(") @contentType(") {
        Some(end) => &rest[..end],
        None => rest.strip_suffix(')')?,
    };
    Some(
        paths
            .split('|')
            .filter(|path| !path.is_empty())
            .map(str::to_string)
            .collect(),
    )
}
