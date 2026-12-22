//! Imports collections, environments and requests from the formats of other
//! tools. Each format has its own module; what they share is in `support`,
//! and what an import collects along the way, in `session`.

use alcy_domain::{
    ApiDocsSource, ApiDocsSourceKind, Collection, CollectionError, EndpointError, Environment,
    EnvironmentError, EnvironmentVariableError, FolderError, HeaderError, SavedRequestError,
};
use serde_json::Value;
use thiserror::Error;

mod auth;
mod bruno;
mod docs;
mod har;
mod har_archive;
mod insomnia;
mod load_test;
mod png_text;
mod postman;
mod script_translation;
mod session;
mod shell_command;
mod support;
mod variable_review;

pub use bruno::{BrunoFile, parse_bruno_directory};
pub use har_archive::{
    HarArchive, HarArchiveBody, HarArchiveCookie, HarArchiveEntry, HarArchiveLimits,
    HarBodyEncoding, HarNameValue, HarTimings, read_har_archive,
};
pub use load_test::{
    LoadImportAnalysis, LoadImportDiagnostic, LoadImportFormat, LoadImportLimits,
    LoadImportRequest, LoadTestImportError, analyze_load_test, analyze_load_test_with_limits,
};
pub use png_text::{IMPORT_PNG_KEYWORD, is_png, png_text};
pub use script_translation::{ScriptDialect, ScriptNote, ScriptNoteKind, Translation, translate};
pub use session::{
    ImportSeverity, ImportWarning, ImportWarningCode, ImportedScript, ScriptOwner, ScriptPhase,
    ScriptStatus, native_scripts,
};
pub use shell_command::parse_shell_commands;
pub use variable_review::{
    EnvironmentMerge, ImportVariableCandidate, MAX_REVIEW_VALUE_BYTES, VariableOrigin,
    VariableSelection, VariableTarget, apply_variable_selection, variable_candidates,
};

pub(crate) const FALLBACK_COLLECTION_NAME: &str = "Imported Collection";
pub(crate) const FALLBACK_FOLDER_NAME: &str = "Imported Folder";
pub(crate) const FALLBACK_REQUEST_NAME: &str = "Imported Request";

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CollectionImportError {
    #[error("documento não é uma coleção externa reconhecida")]
    NotRecognized,
    #[error("versão do formato de coleção não suportada: {0}")]
    UnsupportedVersion(String),
    #[error("coleção externa inválida: {0}")]
    Invalid(String),
}

impl From<EndpointError> for CollectionImportError {
    fn from(error: EndpointError) -> Self {
        Self::Invalid(error.to_string())
    }
}

impl From<HeaderError> for CollectionImportError {
    fn from(error: HeaderError) -> Self {
        Self::Invalid(error.to_string())
    }
}

impl From<SavedRequestError> for CollectionImportError {
    fn from(error: SavedRequestError) -> Self {
        Self::Invalid(error.to_string())
    }
}

impl From<FolderError> for CollectionImportError {
    fn from(error: FolderError) -> Self {
        Self::Invalid(error.to_string())
    }
}

impl From<CollectionError> for CollectionImportError {
    fn from(error: CollectionError) -> Self {
        Self::Invalid(error.to_string())
    }
}

impl From<EnvironmentError> for CollectionImportError {
    fn from(error: EnvironmentError) -> Self {
        Self::Invalid(error.to_string())
    }
}

impl From<EnvironmentVariableError> for CollectionImportError {
    fn from(error: EnvironmentVariableError) -> Self {
        Self::Invalid(error.to_string())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ImportedCollectionData {
    pub collections: Vec<Collection>,
    pub environments: Vec<Environment>,
    /// Detected format, even when no descriptive documentation exists.
    pub source_kind: Option<ApiDocsSourceKind>,
    /// Detected format that has no documentation source kind, so the import
    /// review can still name it.
    pub format: Option<ImportFormat>,
    /// Imported descriptions (ADR 0035), when present. Documented requests
    /// leave with an empty `docs_ref.source_id`, filled by the workspace writer.
    pub docs: Option<ApiDocsSource>,
    /// Converted scripts, already in the collections, with their originals.
    pub scripts: Vec<ImportedScript>,
    pub warnings: Vec<ImportWarning>,
}

/// Formats recognized by this crate that never carry imported
/// documentation (and so have no `ApiDocsSourceKind`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImportFormat {
    /// HTTP Archive 1.2 (spec 0127).
    Har,
}

pub fn parse_collection(raw: &str) -> Result<ImportedCollectionData, CollectionImportError> {
    let root: Value = yaml_serde::from_str(raw)
        .map_err(|error| CollectionImportError::Invalid(error.to_string()))?;
    if har::is_har(&root) {
        return har::map_har(&root);
    }
    if root.get("opencollection").is_some() {
        return bruno::parse_open_collection(&root);
    }

    // The source tool's API wraps collections in `{"collection": {...}}`.
    let value = root
        .get("collection")
        .filter(|inner| inner.get("info").is_some())
        .unwrap_or(&root);
    postman::parse(value)
        .or_else(|| insomnia::parse(value))
        .unwrap_or(Err(CollectionImportError::NotRecognized))
}

#[cfg(test)]
mod tests;
