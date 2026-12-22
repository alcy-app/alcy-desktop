//! What each API of the source tools becomes in Alcy. Only exact equivalents
//! are here; everything else keeps its code and uses `al.compat`.

use super::ScriptDialect;

/// How a script uses a chain such as `pm.environment.get`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Use {
    Call,
    Read,
    Write,
}

/// Restrictions on the arguments of a call for the equivalent to be exact.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Arguments {
    Any,
    /// None at all; the call itself disappears, as the equivalent is a value.
    NoneBecomesValue,
    /// None at all; the call stays.
    NoneBecomesCall,
    /// `{ key, value }`, which becomes two arguments.
    Pair,
    /// Anything but an object or a function.
    Name,
}

type Call = (&'static str, &'static str, Arguments);

use Arguments::{Any, Name, NoneBecomesCall, NoneBecomesValue, Pair};

/// Calls whose whole path matches. Paths leave the root (`pm`) out.
const POSTMAN_CALLS: &[Call] = &[
    ("test", "al.test", Any),
    ("expect", "al.expect", Any),
    ("require", "require", Any),
    ("environment.get", "al.environment.get", Any),
    ("environment.set", "al.environment.set", Any),
    ("environment.has", "al.environment.has", Any),
    ("environment.unset", "al.environment.unset", Any),
    ("environment.clear", "al.environment.clear", Any),
    ("environment.toObject", "al.environment.toObject", Any),
    ("environment.replaceIn", "al.variables.replaceIn", Name),
    ("variables.get", "al.variables.get", Any),
    ("variables.set", "al.variables.set", Any),
    ("variables.has", "al.variables.has", Any),
    ("variables.unset", "al.variables.unset", Any),
    ("variables.clear", "al.variables.clear", Any),
    ("variables.toObject", "al.variables.toObject", Any),
    ("variables.replaceIn", "al.variables.replaceIn", Name),
    ("globals.get", "al.collection.get", Any),
    ("globals.set", "al.collection.set", Any),
    ("globals.has", "al.collection.has", Any),
    ("globals.unset", "al.collection.unset", Any),
    ("globals.toObject", "al.collection.toObject", Any),
    ("globals.replaceIn", "al.variables.replaceIn", Name),
    ("iterationData.get", "al.iterationData.get", Any),
    ("iterationData.toObject", "al.iterationData.toObject", Any),
    ("response.json", "al.response.json", NoneBecomesCall),
    ("response.text", "al.response.text", NoneBecomesCall),
    (
        "response.reason",
        "al.response.statusText",
        NoneBecomesValue,
    ),
    ("response.headers.get", "al.response.headers.get", Any),
    ("response.headers.has", "al.response.headers.has", Name),
    ("request.headers.get", "al.request.headers.get", Any),
    ("request.headers.has", "al.request.headers.has", Name),
    ("request.headers.upsert", "al.request.headers.set", Pair),
    ("request.headers.add", "al.request.headers.add", Pair),
    ("request.headers.remove", "al.request.headers.remove", Name),
    ("request.headers.clear", "al.request.headers.removeAll", Any),
    (
        "request.headers.toObject",
        "al.request.headers.toObject",
        Any,
    ),
    ("request.upsertHeader", "al.request.headers.set", Pair),
    ("request.addHeader", "al.request.headers.add", Pair),
    ("request.removeHeader", "al.request.headers.remove", Name),
    ("request.url.toString", "al.request.url", NoneBecomesValue),
    ("request.body.toString", "al.request.body", NoneBecomesValue),
    ("request.url.query.get", "al.request.query.get", Any),
    ("request.url.query.has", "al.request.query.has", Name),
    (
        "execution.setNextRequest",
        "al.execution.setNextRequest",
        Any,
    ),
    ("execution.skipRequest", "al.execution.skipRequest", Any),
    ("setNextRequest", "al.execution.setNextRequest", Any),
];

/// `collectionVariables`, which in Insomnia is the base environment.
const POSTMAN_ONLY_CALLS: &[Call] = &[
    ("collectionVariables.get", "al.collection.get", Any),
    ("collectionVariables.set", "al.collection.set", Any),
    ("collectionVariables.has", "al.collection.has", Any),
    ("collectionVariables.unset", "al.collection.unset", Any),
    ("collectionVariables.clear", "al.collection.clear", Any),
    (
        "collectionVariables.toObject",
        "al.collection.toObject",
        Any,
    ),
    (
        "collectionVariables.replaceIn",
        "al.variables.replaceIn",
        Name,
    ),
];

const INSOMNIA_ONLY_CALLS: &[Call] = &[
    ("baseEnvironment.get", "al.environment.get", Any),
    ("baseEnvironment.set", "al.environment.set", Any),
    ("baseEnvironment.has", "al.environment.has", Any),
    ("baseEnvironment.unset", "al.environment.unset", Any),
    ("collectionVariables.get", "al.environment.get", Any),
    ("collectionVariables.set", "al.environment.set", Any),
    ("collectionVariables.has", "al.environment.has", Any),
    ("collectionVariables.unset", "al.environment.unset", Any),
];

const LEGACY_POSTMAN_CALLS: &[Call] = &[
    ("setEnvironmentVariable", "al.environment.set", Any),
    ("getEnvironmentVariable", "al.environment.get", Any),
    ("clearEnvironmentVariable", "al.environment.unset", Any),
    ("clearEnvironmentVariables", "al.environment.clear", Any),
    ("setGlobalVariable", "al.collection.set", Any),
    ("getGlobalVariable", "al.collection.get", Any),
    ("clearGlobalVariable", "al.collection.unset", Any),
    ("getResponseHeader", "al.response.headers.get", Any),
    ("setNextRequest", "al.execution.setNextRequest", Any),
];

const BRU_CALLS: &[Call] = &[
    ("getEnvVar", "al.environment.get", Any),
    ("setEnvVar", "al.environment.set", Any),
    ("hasEnvVar", "al.environment.has", Any),
    ("deleteEnvVar", "al.environment.unset", Any),
    ("getAllEnvVars", "al.environment.toObject", Any),
    ("getGlobalEnvVar", "al.collection.get", Any),
    ("setGlobalEnvVar", "al.collection.set", Any),
    ("getCollectionVar", "al.collection.get", Any),
    ("setCollectionVar", "al.collection.set", Any),
    ("hasCollectionVar", "al.collection.has", Any),
    ("deleteCollectionVar", "al.collection.unset", Any),
    ("getFolderVar", "al.folder.get", Any),
    ("getRequestVar", "al.variables.get", Any),
    ("getVar", "al.runtime.get", Any),
    ("setVar", "al.runtime.set", Any),
    ("hasVar", "al.runtime.has", Any),
    ("deleteVar", "al.runtime.unset", Any),
    ("deleteAllVars", "al.runtime.clear", Any),
    ("getAllVars", "al.runtime.toObject", Any),
    ("interpolate", "al.variables.replaceIn", Name),
    ("setNextRequest", "al.execution.setNextRequest", Any),
    ("runner.setNextRequest", "al.execution.setNextRequest", Any),
    ("runner.skipRequest", "al.execution.skipRequest", Any),
    ("runner.stopExecution", "al.execution.stopRun", Any),
];

const REQ_CALLS: &[Call] = &[
    ("getUrl", "al.request.url", NoneBecomesValue),
    ("setUrl", "al.request.setUrl", Any),
    (
        "getMethod",
        "al.request.method.toUpperCase()",
        NoneBecomesValue,
    ),
    ("setMethod", "al.request.setMethod", Any),
    ("getName", "al.info.requestName", NoneBecomesValue),
    ("getHeader", "al.request.headers.get", Any),
    ("getHeaders", "al.request.headers.toObject", Any),
    ("setHeader", "al.request.headers.set", Any),
    ("setHeaders", "al.request.headers.setAll", Any),
    ("deleteHeader", "al.request.headers.remove", Any),
    ("getBody", "al.request.data", NoneBecomesValue),
    ("setBody", "al.request.setBody", Any),
];

const RES_CALLS: &[Call] = &[
    ("getStatus", "al.response.status", NoneBecomesValue),
    ("getStatusText", "al.response.statusText", NoneBecomesValue),
    ("getHeader", "al.response.headers.get", Any),
    ("getBody", "al.response.data", NoneBecomesValue),
    ("getUrl", "al.response.url", NoneBecomesValue),
    ("getResponseTime", "al.response.time", NoneBecomesValue),
];

/// Values read, alone or as the start of a longer chain.
const POSTMAN_VALUES: &[(&str, &str)] = &[
    ("expect", "al.expect"),
    ("response.code", "al.response.status"),
    ("response.status", "al.response.statusText"),
    ("response.responseTime", "al.response.time"),
    ("response.responseSize", "al.response.size"),
    ("response.to", "al.response.to"),
    ("request.method", "al.request.method.toUpperCase()"),
    ("request.body.raw", "al.request.body"),
    ("info.iterationCount", "al.info.iterationCount"),
    ("info.iteration", "al.info.iteration"),
    ("info.requestName", "al.info.requestName"),
    ("info.requestId", "al.info.requestId"),
];

const REQ_VALUES: &[(&str, &str)] = &[
    ("url", "al.request.url"),
    ("method", "al.request.method.toUpperCase()"),
    ("body", "al.request.data"),
    ("name", "al.info.requestName"),
];

const RES_VALUES: &[(&str, &str)] = &[
    ("status", "al.response.status"),
    ("statusText", "al.response.statusText"),
    ("body", "al.response.data"),
    ("responseTime", "al.response.time"),
    ("url", "al.response.url"),
];

const POSTMAN_WRITES: &[(&str, &str)] = &[
    ("request.method", "al.request.method"),
    ("request.body.raw", "al.request.body"),
];

const REQ_WRITES: &[(&str, &str)] = &[("url", "al.request.url"), ("method", "al.request.method")];

/// First names below `pm` and `insomnia` that the compatibility layer has.
const POSTMAN_KNOWN: &[&str] = &[
    "info",
    "environment",
    "collectionVariables",
    "globals",
    "variables",
    "iterationData",
    "request",
    "response",
    "cookies",
    "test",
    "expect",
    "sendRequest",
    "require",
    "execution",
    "setNextRequest",
    "visualizer",
];

const INSOMNIA_KNOWN: &[&str] = &["baseEnvironment", "baseGlobals", "parentFolders"];

/// Paths the compatibility layer refuses when they run.
const UNSUPPORTED: &[(&str, &[&str])] = &[
    (
        "pm",
        &[
            "vault",
            "execution.runRequest",
            "request.auth",
            "request.certificate",
            "request.proxy",
            "response.stream",
            "datasets",
            "mock",
            "state",
        ],
    ),
    (
        "insomnia",
        &[
            "vault",
            "execution.runRequest",
            "request.auth",
            "request.certificate",
            "request.proxy",
        ],
    ),
    (
        "bru",
        &[
            "getProcessEnv",
            "getSecretVar",
            "getOauth2CredentialVar",
            "resetOauth2Credential",
            "cwd",
            "runRequest",
            "getTestResults",
            "getAssertionResults",
            "visualize",
        ],
    ),
    (
        "req",
        &[
            "getPathParams",
            "getAuthMode",
            "setMaxRedirects",
            "getTimeout",
            "setTimeout",
            "onFail",
            "disableParsingResponseJson",
        ],
    ),
    ("res", &[]),
    ("postman", &[]),
];

/// Names a script of `dialect` gets for free, besides the standard ones.
pub(super) fn roots(dialect: ScriptDialect) -> &'static [&'static str] {
    match dialect {
        ScriptDialect::Postman => &["pm", "postman"],
        ScriptDialect::Insomnia => &["insomnia"],
        ScriptDialect::Bruno => &["bru", "req", "res"],
    }
}

/// Globals of the sandbox Postman had before `pm`, still in many scripts.
pub(super) const LEGACY_NAMES: &[&str] = &[
    "responseBody",
    "responseCode",
    "responseTime",
    "responseHeaders",
    "responseCookies",
    "tests",
    "environment",
    "globals",
    "data",
    "iteration",
    "request",
    "xml2Json",
];

/// Libraries that need no `require` in the source tools.
pub(super) fn global_library(dialect: ScriptDialect, name: &str) -> Option<&'static str> {
    if dialect == ScriptDialect::Bruno {
        return None;
    }
    match name {
        "_" => Some("lodash"),
        "CryptoJS" => Some("crypto-js"),
        "moment" => Some("moment"),
        "tv4" => Some("tv4"),
        "cheerio" => Some("cheerio"),
        _ => None,
    }
}

pub(super) fn call(root: &str, path: &str) -> Option<(&'static str, Arguments)> {
    let tables: &[&[Call]] = match root {
        "pm" => &[POSTMAN_CALLS, POSTMAN_ONLY_CALLS],
        "insomnia" => &[POSTMAN_CALLS, INSOMNIA_ONLY_CALLS],
        "postman" => &[LEGACY_POSTMAN_CALLS],
        "bru" => &[BRU_CALLS],
        "req" => &[REQ_CALLS],
        "res" => &[RES_CALLS],
        _ => &[],
    };
    tables
        .iter()
        .flat_map(|table| table.iter())
        .find(|(from, _, _)| *from == path)
        .map(|(_, to, arguments)| (*to, *arguments))
}

/// The value at the start of `members`: how many of them it covers and what
/// it becomes.
pub(super) fn value(root: &str, members: &[&str]) -> Option<(usize, &'static str)> {
    let table = match root {
        "pm" | "insomnia" => POSTMAN_VALUES,
        "req" => REQ_VALUES,
        "res" => RES_VALUES,
        _ => return None,
    };
    table
        .iter()
        .filter_map(|(from, to)| {
            let count = from.split('.').count();
            (members.len() >= count && members[..count].join(".") == *from).then_some((count, *to))
        })
        .max_by_key(|(count, _)| *count)
}

pub(super) fn write(root: &str, path: &str) -> Option<&'static str> {
    let table = match root {
        "pm" | "insomnia" => POSTMAN_WRITES,
        "req" => REQ_WRITES,
        _ => return None,
    };
    table
        .iter()
        .find(|(from, _)| *from == path)
        .map(|(_, to)| *to)
}

/// Whether running this path is known to fail even with `al.compat`.
pub(super) fn is_unsupported(root: &str, members: &[&str]) -> bool {
    let path = members.join(".");
    let refused = UNSUPPORTED
        .iter()
        .filter(|(owner, _)| *owner == root)
        .flat_map(|(_, paths)| paths.iter())
        .any(|refused| {
            path.strip_prefix(refused)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('.'))
        });
    let unknown = matches!(root, "pm" | "insomnia")
        && members.first().is_some_and(|first| {
            let is_known = POSTMAN_KNOWN.contains(first)
                || (root == "insomnia" && INSOMNIA_KNOWN.contains(first));
            !is_known
        });
    refused || unknown
}

/// Where a `require` of the source tool comes from in Alcy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Module {
    Bundled,
    /// An npm package at a version known to run in the sandbox.
    Npm(&'static str),
    /// Already a versioned npm name.
    AsWritten,
    Unknown,
}

pub(super) fn module(name: &str) -> Module {
    match name {
        "lodash" | "crypto-js" | "moment" | "uuid" | "chai" | "atob" | "btoa" | "url"
        | "querystring" | "assert" | "axios" => Module::Bundled,
        "ajv" => Module::Npm("npm:ajv@8.17.1"),
        "tv4" => Module::Npm("npm:tv4@1.3.0"),
        "cheerio" => Module::Npm("npm:cheerio@1.0.0"),
        "xml2js" => Module::Npm("npm:xml2js@0.6.2"),
        "csv-parse/lib/sync" | "csv-parse/sync" => Module::Npm("npm:csv-parse@5.5.6/sync"),
        "nanoid" => Module::Npm("npm:nanoid@5.0.9"),
        name if name.starts_with("npm:") => Module::AsWritten,
        _ => Module::Unknown,
    }
}
