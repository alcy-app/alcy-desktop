//! What a script may ask of the app while it runs: HTTP calls and cookies.
//! The crate itself performs no I/O; the app implements [`ScriptHost`].

use std::sync::mpsc::Sender;

use crate::{ScriptHeader, ScriptVariable};

/// A call made with `al.sendRequest`, variables already resolved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScriptHttpRequest {
    pub url: String,
    pub method: String,
    pub headers: Vec<ScriptHeader>,
    pub body: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScriptHttpResponse {
    pub status: u16,
    pub status_text: String,
    pub time_ms: u64,
    pub size_bytes: usize,
    pub url: String,
    pub headers: Vec<ScriptHeader>,
    /// Text body; `None` for binary responses.
    pub body: Option<String>,
}

pub(crate) type ReplyMessage = (u64, Result<ScriptHttpResponse, String>);

/// Delivers the result of one call to the script waiting for it. Dropped
/// without an answer, it reports the call as interrupted.
#[derive(Debug)]
pub struct ScriptReply {
    id: u64,
    sender: Option<Sender<ReplyMessage>>,
}

impl ScriptReply {
    pub(crate) fn new(id: u64, sender: Sender<ReplyMessage>) -> Self {
        Self {
            id,
            sender: Some(sender),
        }
    }

    pub fn send(mut self, result: Result<ScriptHttpResponse, String>) {
        if let Some(sender) = self.sender.take() {
            // The script may have ended already; nobody is waiting then.
            let _ = sender.send((self.id, result));
        }
    }
}

impl Drop for ScriptReply {
    fn drop(&mut self) {
        if let Some(sender) = self.sender.take() {
            let _ = sender.send((self.id, Err("a chamada foi interrompida".to_string())));
        }
    }
}

/// Services the app offers to a running script. Called from the script's own
/// thread, so `send` must hand the call over and return.
pub trait ScriptHost: Send + Sync {
    fn send(&self, request: ScriptHttpRequest, reply: ScriptReply);

    /// Cookies that would be sent to `url`.
    fn cookies(&self, _url: &str) -> Vec<ScriptVariable> {
        Vec::new()
    }

    fn set_cookie(&self, _url: &str, _name: &str, _value: &str) -> Result<(), String> {
        Err("cookies não estão disponíveis neste script".to_string())
    }

    /// Removes one cookie of `url`, or all of them without a name.
    fn remove_cookie(&self, _url: &str, _name: Option<&str>) -> Result<(), String> {
        Err("cookies não estão disponíveis neste script".to_string())
    }

    /// True once the user cancelled the run the script belongs to.
    fn is_cancelled(&self) -> bool {
        false
    }
}

/// A host without network or cookies.
pub struct OfflineHost;

impl ScriptHost for OfflineHost {
    fn send(&self, _request: ScriptHttpRequest, reply: ScriptReply) {
        reply.send(Err(
            "al.sendRequest não está disponível neste script".to_string()
        ));
    }
}
