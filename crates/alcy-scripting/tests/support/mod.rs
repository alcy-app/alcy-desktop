//! A request, a response and a host that answers by itself.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use alcy_scripting::{
    ScriptError, ScriptHeader, ScriptHost, ScriptHttpRequest, ScriptHttpResponse, ScriptInfo,
    ScriptInput, ScriptIteration, ScriptOutput, ScriptPhase, ScriptReply, ScriptRequest,
    ScriptResponse, ScriptSegment, ScriptVariable, run_scripts,
};

pub fn var(name: &str, value: &str) -> ScriptVariable {
    ScriptVariable {
        name: name.to_string(),
        value: value.to_string(),
    }
}

pub fn header(name: &str, value: &str) -> ScriptHeader {
    ScriptHeader {
        name: name.to_string(),
        value: value.to_string(),
    }
}

pub fn input() -> ScriptInput {
    ScriptInput {
        info: ScriptInfo {
            request_id: "r1".to_string(),
            request_name: "Criar pedido".to_string(),
            path: vec!["Loja".to_string(), "Criar pedido".to_string()],
            environment_name: "Local".to_string(),
            runner: false,
        },
        cookies: vec![var("sid", "s1")],
        request: ScriptRequest {
            grpc: None,
            websocket: None,
            url: "https://{{host}}/orders?a=1".to_string(),
            method: "post".to_string(),
            body: r#"{"n":1}"#.to_string(),
            headers: vec![header("Accept", "*/*")],
        },
        response: None,
        environment: vec![var("host", "api.example.com"), var("token", "abc")],
        collection: Some(vec![var("shared", "c")]),
        folder: None,
        local: Vec::new(),
        runtime: Vec::new(),
        iteration: ScriptIteration::default(),
        packages: Arc::default(),
    }
}

pub fn answered(body: &str) -> ScriptInput {
    let mut input = input();
    input.response = Some(ScriptResponse {
        grpc: None,
        websocket: None,
        status: 201,
        status_text: "Created".to_string(),
        time_ms: 42,
        size_bytes: body.len(),
        url: "https://api.example.com/orders".to_string(),
        headers: vec![header("Content-Type", "application/json")],
        body: Some(body.to_string()),
    });
    input
}

/// Answers every call with its own URL and records what was asked.
#[derive(Default)]
pub struct EchoHost {
    pub calls: Mutex<Vec<ScriptHttpRequest>>,
    pub cancelled: AtomicBool,
    /// Keeps replies unanswered, as a server that hangs.
    pub hang: bool,
    pub held: Mutex<Vec<ScriptReply>>,
}

impl ScriptHost for EchoHost {
    fn send(&self, request: ScriptHttpRequest, reply: ScriptReply) {
        self.calls.lock().unwrap().push(request.clone());
        if self.hang {
            self.held.lock().unwrap().push(reply);
            return;
        }
        reply.send(Ok(ScriptHttpResponse {
            status: if request.url.contains("missing") {
                404
            } else {
                200
            },
            status_text: "OK".to_string(),
            time_ms: 5,
            size_bytes: 10,
            url: request.url.clone(),
            headers: vec![header("Content-Type", "application/json")],
            body: Some(serde_json_like(&request.url)),
        }));
    }

    fn cookies(&self, _url: &str) -> Vec<ScriptVariable> {
        vec![var("jar", "1")]
    }

    fn set_cookie(&self, _: &str, _: &str, _: &str) -> Result<(), String> {
        Ok(())
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }
}

pub fn serde_json_like(url: &str) -> String {
    format!(r#"{{"token":"new","url":"{url}"}}"#)
}

pub fn run_with(
    phase: ScriptPhase,
    source: &str,
    input: &ScriptInput,
    host: Arc<dyn ScriptHost>,
) -> Result<ScriptOutput, ScriptError> {
    run_scripts(phase, &[ScriptSegment::own(source)], input, host)
}
