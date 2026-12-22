//! What an import collects while it walks a source tree: generated ids,
//! documentation, converted scripts and warnings, each with the path of the
//! item it belongs to.

use std::collections::HashSet;

use alcy_domain::{
    ApiDocsSourceKind, Authentication, Collection, Environment, EnvironmentVariable, Folder,
    SavedRequest, ScopeScripts, is_dynamic_variable,
};
use serde_json::Value;

use crate::ImportedCollectionData;
use crate::auth::{ImportedAuth, map_auth};
use crate::docs::{DocsCollector, ParameterFields};
use crate::script_translation::{ScriptDialect, ScriptNote, ScriptNoteKind, translate};
use crate::support::IdGenerator;
use crate::variable_review::{for_each_auth_text, for_each_placeholder, for_each_request_text};

/// Something the import could not keep as it was.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ImportWarningCode {
    /// A protocol Alcy does not have; the item stayed out.
    SkippedProtocol,
    /// An HTTP method Alcy does not have; the request stayed out.
    UnsupportedMethod,
    /// The entry has no usable request; it stayed out.
    InvalidEntry,
    /// Imported without authentication.
    UnsupportedAuthentication,
    /// Only the saved token came; it is not renewed.
    SavedTokenOnly,
    /// Imported without its body.
    UnsupportedBody,
    /// A file whose content or path the source does not have.
    SkippedFile,
    /// A gRPC request whose `.proto` has to be chosen again.
    MissingProto,
    /// `{{$name}}` with no equivalent, sent as it is written.
    UnknownDynamicVariable,
    /// `{% name %}`, sent as it is written.
    TemplateTag,
    /// A script of an event Alcy does not run.
    SkippedScriptEvent,
    /// Saved responses in a layout that is not read.
    SkippedExamples,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImportSeverity {
    /// Did not come at all.
    Blocked,
    /// Came, but does not work as before without a change.
    Attention,
}

impl ImportSeverity {
    pub fn as_key(self) -> &'static str {
        match self {
            Self::Blocked => "blocked",
            Self::Attention => "attention",
        }
    }
}

impl ImportWarningCode {
    pub fn severity(self) -> ImportSeverity {
        match self {
            Self::SkippedProtocol | Self::UnsupportedMethod | Self::InvalidEntry => {
                ImportSeverity::Blocked
            }
            _ => ImportSeverity::Attention,
        }
    }

    /// Stable key that crosses the IPC boundary.
    pub fn as_key(self) -> &'static str {
        match self {
            Self::SkippedProtocol => "skippedProtocol",
            Self::UnsupportedMethod => "unsupportedMethod",
            Self::InvalidEntry => "invalidEntry",
            Self::UnsupportedAuthentication => "unsupportedAuthentication",
            Self::SavedTokenOnly => "savedTokenOnly",
            Self::UnsupportedBody => "unsupportedBody",
            Self::SkippedFile => "skippedFile",
            Self::MissingProto => "missingProto",
            Self::UnknownDynamicVariable => "unknownDynamicVariable",
            Self::TemplateTag => "templateTag",
            Self::SkippedScriptEvent => "skippedScriptEvent",
            Self::SkippedExamples => "skippedExamples",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ImportWarning {
    pub code: ImportWarningCode,
    /// Names from the collection to the item, joined with ` / `.
    pub path: String,
    /// The protocol, method, field or name the warning is about.
    pub detail: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScriptOwner {
    Collection,
    Folder,
    Request,
}

impl ScriptOwner {
    pub fn as_key(self) -> &'static str {
        match self {
            Self::Collection => "collection",
            Self::Folder => "folder",
            Self::Request => "request",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScriptPhase {
    PreRequest,
    PostResponse,
}

impl ScriptPhase {
    pub fn as_key(self) -> &'static str {
        match self {
            Self::PreRequest => "preRequest",
            Self::PostResponse => "postResponse",
        }
    }
}

/// How ready a converted script is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScriptStatus {
    /// Entirely on Alcy's API.
    Converted,
    /// Part of it runs through `al.compat`.
    Compatible,
    /// Something in it does not run in Alcy.
    NeedsReview,
}

impl ScriptStatus {
    pub fn as_key(self) -> &'static str {
        match self {
            Self::Converted => "converted",
            Self::Compatible => "compatible",
            Self::NeedsReview => "needsReview",
        }
    }
}

/// A script of the source and what it became, for the import review. The
/// conversion itself already is in the collection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportedScript {
    pub owner: ScriptOwner,
    pub phase: ScriptPhase,
    /// Names from the collection to the owner, joined with ` / `.
    pub path: String,
    pub original: String,
    pub converted: String,
    pub notes: Vec<ScriptNote>,
    pub uses_compat: bool,
}

impl ImportedScript {
    pub fn status(&self) -> ScriptStatus {
        let blocked = self.notes.iter().any(|note| {
            matches!(
                note.kind,
                ScriptNoteKind::SyntaxError
                    | ScriptNoteKind::NotAnalyzed
                    | ScriptNoteKind::Unsupported
                    | ScriptNoteKind::UnknownModule
            )
        });
        if blocked {
            ScriptStatus::NeedsReview
        } else if self.uses_compat {
            ScriptStatus::Compatible
        } else {
            ScriptStatus::Converted
        }
    }

    pub fn uses_network(&self) -> bool {
        self.notes
            .iter()
            .any(|note| note.kind == ScriptNoteKind::Network)
    }
}

/// Scripts of collections already in Alcy's format, for the same review.
pub fn native_scripts(collections: &[Collection]) -> Vec<ImportedScript> {
    fn add(found: &mut Vec<ImportedScript>, owner: ScriptOwner, path: &str, pre: &str, post: &str) {
        for (phase, source) in [
            (ScriptPhase::PreRequest, pre),
            (ScriptPhase::PostResponse, post),
        ] {
            if !source.trim().is_empty() {
                found.push(ImportedScript {
                    owner,
                    phase,
                    path: path.to_string(),
                    original: source.to_string(),
                    converted: source.to_string(),
                    notes: Vec::new(),
                    uses_compat: false,
                });
            }
        }
    }
    fn inside(
        found: &mut Vec<ImportedScript>,
        path: &str,
        folders: &[Folder],
        requests: &[SavedRequest],
    ) {
        for folder in folders {
            let path = format!("{path} / {}", folder.name());
            let scripts = &folder.scripts;
            add(
                found,
                ScriptOwner::Folder,
                &path,
                &scripts.pre_request,
                &scripts.post_response,
            );
            inside(found, &path, folder.folders(), folder.requests());
        }
        for saved in requests {
            add(
                found,
                ScriptOwner::Request,
                &format!("{path} / {}", saved.name()),
                &saved.request.pre_request_script,
                &saved.request.post_response_script,
            );
        }
    }
    let mut found = Vec::new();
    for collection in collections {
        let scripts = &collection.scripts;
        add(
            &mut found,
            ScriptOwner::Collection,
            collection.name(),
            &scripts.pre_request,
            &scripts.post_response,
        );
        inside(
            &mut found,
            collection.name(),
            collection.folders(),
            collection.requests(),
        );
    }
    found
}

pub(crate) struct ImportSession {
    pub ids: IdGenerator,
    kind: ApiDocsSourceKind,
    dialect: ScriptDialect,
    docs: DocsCollector,
    path: Vec<String>,
    scripts: Vec<ImportedScript>,
    warnings: Vec<ImportWarning>,
    /// The same problem in the same item is said once.
    known: HashSet<ImportWarning>,
}

impl ImportSession {
    pub fn new(kind: ApiDocsSourceKind, dialect: ScriptDialect) -> Self {
        Self {
            ids: IdGenerator::new(),
            kind,
            dialect,
            docs: DocsCollector::new(kind),
            path: Vec::new(),
            scripts: Vec::new(),
            warnings: Vec::new(),
            known: HashSet::new(),
        }
    }

    pub fn enter(&mut self, name: &str) {
        self.path.push(name.to_string());
    }

    pub fn leave(&mut self) {
        self.path.pop();
    }

    pub fn warn(&mut self, code: ImportWarningCode, detail: impl Into<String>) {
        let warning = ImportWarning {
            code,
            path: self.path.join(" / "),
            detail: detail.into(),
        };
        if self.known.insert(warning.clone()) {
            self.warnings.push(warning);
        }
    }

    /// Warns about an item that did not become a request.
    pub fn skip(&mut self, name: &str, code: ImportWarningCode, detail: &str) {
        self.enter(name);
        self.warn(code, detail);
        self.leave();
    }

    pub fn script(&mut self, owner: ScriptOwner, phase: ScriptPhase, source: &str) -> String {
        self.script_from(owner, phase, source, source)
    }

    /// Like [`Self::script`], for a `source` assembled from what the person
    /// wrote, which is what the review shows.
    pub fn script_from(
        &mut self,
        owner: ScriptOwner,
        phase: ScriptPhase,
        original: &str,
        source: &str,
    ) -> String {
        if source.trim().is_empty() {
            return String::new();
        }
        let translation = translate(source, self.dialect);
        self.scripts.push(ImportedScript {
            owner,
            phase,
            path: self.path.join(" / "),
            original: original.to_string(),
            converted: translation.source.clone(),
            notes: translation.notes,
            uses_compat: translation.uses_compat,
        });
        translation.source
    }

    pub fn scripts(&mut self, owner: ScriptOwner, pre: &str, post: &str) -> ScopeScripts {
        ScopeScripts {
            pre_request: self.script(owner, ScriptPhase::PreRequest, pre),
            post_response: self.script(owner, ScriptPhase::PostResponse, post),
        }
    }

    pub fn auth(&mut self, kind: &str, field: &dyn Fn(&[&str]) -> Option<String>) -> ImportedAuth {
        let mapped = map_auth(kind, field);
        if let Some(code) = mapped.warning {
            self.warn(code, kind);
        }
        match mapped.auth {
            ImportedAuth::Own(mut authentication) => {
                self.check_auth(&mut authentication);
                ImportedAuth::Own(authentication)
            }
            auth => auth,
        }
    }

    fn check_auth(&mut self, authentication: &mut Authentication) {
        let mut found = Vec::new();
        for_each_auth_text(authentication, &mut |text| {
            check_text(text, self.dialect, &mut found)
        });
        self.report(found);
    }

    pub fn variables(
        &mut self,
        variables: Vec<EnvironmentVariable>,
    ) -> Result<Vec<EnvironmentVariable>, crate::CollectionImportError> {
        let mut found = Vec::new();
        let checked = variables
            .into_iter()
            .map(|variable| {
                let mut value = variable.value().to_string();
                check_text(&mut value, self.dialect, &mut found);
                if value == variable.value() {
                    return Ok(variable);
                }
                EnvironmentVariable::new(variable.name(), value, variable.sensitive)
            })
            .collect::<Result<_, _>>()?;
        self.report(found);
        Ok(checked)
    }

    /// Checks the texts of a request; every mapped request goes through here.
    pub fn check_request(&mut self, saved: &mut SavedRequest) {
        let mut found = Vec::new();
        for_each_request_text(&mut saved.request, &mut |text| {
            check_text(text, self.dialect, &mut found)
        });
        self.report(found);
    }

    fn report(&mut self, found: Vec<(ImportWarningCode, String)>) {
        for (code, detail) in found {
            self.warn(code, detail);
        }
    }

    pub fn document(
        &mut self,
        saved: SavedRequest,
        description: Option<&Value>,
        fields: ParameterFields<'_>,
    ) -> SavedRequest {
        self.docs.attach(saved, description, fields)
    }

    pub fn finish(
        self,
        collections: Vec<Collection>,
        environments: Vec<Environment>,
    ) -> ImportedCollectionData {
        let title = collections
            .iter()
            .map(Collection::name)
            .collect::<Vec<_>>()
            .join(", ");
        ImportedCollectionData {
            docs: self.docs.finish(&title),
            collections,
            environments,
            source_kind: Some(self.kind),
            format: None,
            scripts: self.scripts,
            warnings: self.warnings,
        }
    }
}

/// Converts the template tags that have an equal and reports the references
/// that would be sent as they are written.
fn check_text(
    text: &mut String,
    dialect: ScriptDialect,
    found: &mut Vec<(ImportWarningCode, String)>,
) {
    if dialect == ScriptDialect::Insomnia && text.contains("{%") {
        convert_tags(text, found);
    }
    for_each_placeholder(text, |name| {
        if name.starts_with('$') && !is_dynamic_variable(name) {
            found.push((ImportWarningCode::UnknownDynamicVariable, name.to_string()));
        }
    });
}

fn convert_tags(text: &mut String, found: &mut Vec<(ImportWarningCode, String)>) {
    let mut result = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(start) = rest.find("{%") {
        let Some(length) = rest[start..].find("%}") else {
            break;
        };
        let end = start + length + 2;
        let content = rest[start + 2..end - 2].trim_matches(['-', ' ']);
        let (name, arguments) = content.split_once(' ').unwrap_or((content, ""));
        result.push_str(&rest[..start]);
        let argument = arguments
            .split(',')
            .next()
            .unwrap_or_default()
            .trim()
            .trim_matches(['\'', '"']);
        match (name, argument) {
            ("uuid", _) => result.push_str("{{$guid}}"),
            ("now" | "timestamp", "" | "iso-8601") => result.push_str("{{$isoTimestamp}}"),
            ("now" | "timestamp", "unix") => result.push_str("{{$timestamp}}"),
            _ => {
                result.push_str(&rest[start..end]);
                found.push((ImportWarningCode::TemplateTag, name.to_string()));
            }
        }
        rest = &rest[end..];
    }
    result.push_str(rest);
    *text = result;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tags_with_an_equal_are_converted_and_the_rest_is_reported() {
        let mut found = Vec::new();
        let mut text = "{% uuid 'v4' %}-{% now 'iso-8601', '' %}-{% timestamp 'unix' %}-{% response 'body', 'req_1' %}-{% open".to_string();

        check_text(&mut text, ScriptDialect::Insomnia, &mut found);

        assert_eq!(
            text,
            "{{$guid}}-{{$isoTimestamp}}-{{$timestamp}}-{% response 'body', 'req_1' %}-{% open"
        );
        assert_eq!(
            found,
            [(ImportWarningCode::TemplateTag, "response".to_string())]
        );
    }

    #[test]
    fn only_unknown_dynamic_variables_are_reported() {
        let mut found = Vec::new();
        let mut text = "{{$guid}} {{ $randomEmail }} {{plain}}".to_string();

        check_text(&mut text, ScriptDialect::Postman, &mut found);

        assert_eq!(
            found,
            [(
                ImportWarningCode::UnknownDynamicVariable,
                "$randomEmail".to_string()
            )]
        );
    }
}
