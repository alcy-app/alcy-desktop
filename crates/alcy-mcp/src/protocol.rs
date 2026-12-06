//! The MCP subset Alcy serves (ADR 0083): `initialize`, `ping`, `tools/list`
//! and `tools/call`, without sessions or server-initiated messages. Each HTTP
//! body is one JSON-RPC message or a batch of them.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use alcy_app::{
    AgentFeatures, AgentToolHost, ToolClass, ToolOutcome, agent_tool_catalog_for, agent_tool_class,
    is_document_tool, mcp_server_instructions, run_agent_tool,
};
use serde_json::{Value, json};

/// Protocol versions this server speaks, newest first.
pub const SUPPORTED_PROTOCOL_VERSIONS: [&str; 4] =
    ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/// Longest a tool call may wait, approval included, before it fails.
pub const CALL_TIMEOUT: Duration = Duration::from_secs(10 * 60);

const PARSE_ERROR: i64 = -32700;
const INVALID_REQUEST: i64 = -32600;
const METHOD_NOT_FOUND: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;

/// Answer to one HTTP body.
#[derive(Debug, Clone, PartialEq)]
pub enum Reply {
    /// A response (or batch of responses) to send as JSON.
    Json(Value),
    /// Only notifications or responses arrived: nothing to answer (`202`).
    Accepted,
}

/// What `initialize` reports and how tool calls are named.
pub struct ServerIdentity {
    pub version: String,
    instructions: String,
    call_ids: AtomicU64,
}

impl ServerIdentity {
    pub fn new(version: impl Into<String>) -> Self {
        Self {
            version: version.into(),
            instructions: mcp_server_instructions(),
            call_ids: AtomicU64::new(0),
        }
    }

    fn next_call_id(&self) -> String {
        format!("mcp-{}", self.call_ids.fetch_add(1, Ordering::Relaxed) + 1)
    }
}

/// External agents get the chat's catalog without the document tools, which
/// take the chat transcript as a source.
fn exposed(name: &str) -> Option<ToolClass> {
    if is_document_tool(name) {
        return None;
    }
    agent_tool_class(name)
}

pub fn tool_list() -> Value {
    let tools: Vec<Value> = agent_tool_catalog_for(AgentFeatures { documents: false })
        .into_iter()
        .map(|tool| {
            let read_only = exposed(&tool.name) == Some(ToolClass::Read);
            json!({
                "name": tool.name,
                "description": tool.description,
                "inputSchema": tool.input_schema,
                "annotations": { "readOnlyHint": read_only },
            })
        })
        .collect();
    json!({ "tools": tools })
}

pub async fn handle_body<H: AgentToolHost>(
    host: &H,
    identity: &ServerIdentity,
    body: &[u8],
) -> Reply {
    let message: Value = match serde_json::from_slice(body) {
        Ok(message) => message,
        Err(_) => return Reply::Json(error(Value::Null, PARSE_ERROR, "Parse error")),
    };
    match message {
        Value::Array(messages) if messages.is_empty() => {
            Reply::Json(error(Value::Null, INVALID_REQUEST, "Empty batch"))
        }
        Value::Array(messages) => {
            let mut responses = Vec::new();
            for message in &messages {
                if let Some(response) = handle_message(host, identity, message).await {
                    responses.push(response);
                }
            }
            if responses.is_empty() {
                Reply::Accepted
            } else {
                Reply::Json(Value::Array(responses))
            }
        }
        message => match handle_message(host, identity, &message).await {
            Some(response) => Reply::Json(response),
            None => Reply::Accepted,
        },
    }
}

/// `None` for notifications and for responses the client sends back.
async fn handle_message<H: AgentToolHost>(
    host: &H,
    identity: &ServerIdentity,
    message: &Value,
) -> Option<Value> {
    let Some(object) = message.as_object() else {
        return Some(error(Value::Null, INVALID_REQUEST, "Invalid request"));
    };
    let id = object.get("id").cloned();
    let Some(method) = object.get("method").and_then(Value::as_str) else {
        // A response to a server request; this server sends none.
        return match id {
            Some(_) if object.contains_key("result") || object.contains_key("error") => None,
            id => Some(error(
                id.unwrap_or(Value::Null),
                INVALID_REQUEST,
                "Invalid request",
            )),
        };
    };
    let id = id?;
    if object.get("jsonrpc").and_then(Value::as_str) != Some("2.0")
        || !(id.is_string() || id.is_number())
    {
        return Some(error(id, INVALID_REQUEST, "Invalid request"));
    }
    let params = object.get("params").cloned().unwrap_or(Value::Null);
    let response = match method {
        "initialize" => success(id, initialize(identity, &params)),
        "ping" => success(id, json!({})),
        "tools/list" => success(id, tool_list()),
        "tools/call" => match call_arguments(&params) {
            Ok((name, arguments)) => {
                let outcome = call_tool(host, identity, name, &arguments).await;
                success(
                    id,
                    json!({
                        "content": [{ "type": "text", "text": outcome.content }],
                        "isError": outcome.is_error,
                    }),
                )
            }
            Err(message) => error(id, INVALID_PARAMS, message),
        },
        _ => error(id, METHOD_NOT_FOUND, "Method not found"),
    };
    Some(response)
}

fn initialize(identity: &ServerIdentity, params: &Value) -> Value {
    let requested = params.get("protocolVersion").and_then(Value::as_str);
    let version = requested
        .filter(|version| SUPPORTED_PROTOCOL_VERSIONS.contains(version))
        .unwrap_or(SUPPORTED_PROTOCOL_VERSIONS[0]);
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": { "listChanged": false } },
        "serverInfo": { "name": "alcy", "title": "Alcy", "version": identity.version },
        "instructions": identity.instructions,
    })
}

fn call_arguments(params: &Value) -> Result<(&str, Value), &'static str> {
    let name = params
        .get("name")
        .and_then(Value::as_str)
        .ok_or("'name' is required")?;
    let arguments = match params.get("arguments") {
        None | Some(Value::Null) => json!({}),
        Some(arguments @ Value::Object(_)) => arguments.clone(),
        Some(_) => return Err("'arguments' must be an object"),
    };
    Ok((name, arguments))
}

async fn call_tool<H: AgentToolHost>(
    host: &H,
    identity: &ServerIdentity,
    name: &str,
    arguments: &Value,
) -> ToolOutcome {
    if exposed(name).is_none() {
        return ToolOutcome::error(format!("Unknown tool '{name}'."));
    }
    let call_id = identity.next_call_id();
    tokio::time::timeout(
        CALL_TIMEOUT,
        run_agent_tool(host, &call_id, name, arguments),
    )
    .await
    .unwrap_or_else(|_| {
        ToolOutcome::error("Alcy did not answer in time. Ask the user to check the Alcy window.")
    })
}

fn success(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

#[cfg(test)]
mod tests {
    use std::future::Future;
    use std::sync::Mutex;

    use alcy_app::ToolCall;

    use super::*;

    #[derive(Default)]
    struct Host {
        calls: Mutex<Vec<(String, String, ToolClass, Value)>>,
    }

    impl AgentToolHost for Host {
        fn call(&self, call: &ToolCall<'_>) -> impl Future<Output = ToolOutcome> + Send {
            self.calls.lock().unwrap().push((
                call.id.into(),
                call.name.into(),
                call.class,
                call.input.clone(),
            ));
            let content = format!("ran {}", call.name);
            async move {
                ToolOutcome {
                    content,
                    is_error: false,
                }
            }
        }
    }

    async fn reply(host: &Host, body: Value) -> Reply {
        let identity = ServerIdentity::new("1.2.3");
        handle_body(host, &identity, body.to_string().as_bytes()).await
    }

    fn json_of(reply: Reply) -> Value {
        match reply {
            Reply::Json(value) => value,
            Reply::Accepted => panic!("expected a JSON reply"),
        }
    }

    #[tokio::test]
    async fn initialize_negotiates_the_version_and_sends_instructions() {
        let host = Host::default();
        let known = json_of(
            reply(
                &host,
                json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}),
            )
            .await,
        );
        assert_eq!(known["id"], 1);
        assert_eq!(known["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(known["result"]["serverInfo"]["version"], "1.2.3");
        assert!(known["result"]["capabilities"]["tools"].is_object());
        assert!(
            known["result"]["instructions"]
                .as_str()
                .unwrap()
                .contains("Alcy window")
        );
        let future = json_of(
            reply(
                &host,
                json!({"jsonrpc":"2.0","id":"a","method":"initialize","params":{"protocolVersion":"2099-01-01"}}),
            )
            .await,
        );
        assert_eq!(
            future["result"]["protocolVersion"],
            SUPPORTED_PROTOCOL_VERSIONS[0]
        );
    }

    #[tokio::test]
    async fn the_list_leaves_document_tools_out_and_marks_reads() {
        let host = Host::default();
        let list =
            json_of(reply(&host, json!({"jsonrpc":"2.0","id":2,"method":"tools/list"})).await);
        let tools = list["result"]["tools"].as_array().unwrap();
        let names: Vec<&str> = tools
            .iter()
            .map(|tool| tool["name"].as_str().unwrap())
            .collect();
        assert!(names.contains(&"list_open_tabs") && names.contains(&"send_request"));
        assert!(!names.iter().any(|name| is_document_tool(name)));
        let read_only = |name: &str| {
            tools.iter().find(|tool| tool["name"] == name).unwrap()["annotations"]["readOnlyHint"]
                .as_bool()
                .unwrap()
        };
        assert!(read_only("list_open_tabs"));
        assert!(!read_only("send_request"));
        assert!(
            tools
                .iter()
                .all(|tool| tool["inputSchema"]["type"] == "object")
        );
    }

    #[tokio::test]
    async fn a_call_runs_through_the_host_with_normalized_arguments() {
        let host = Host::default();
        let result = json_of(
            reply(
                &host,
                json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_open_tabs"}}),
            )
            .await,
        );
        assert_eq!(result["result"]["isError"], false);
        assert_eq!(result["result"]["content"][0]["type"], "text");
        assert_eq!(result["result"]["content"][0]["text"], "ran list_open_tabs");
        let calls = host.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, "mcp-1");
        assert_eq!(calls[0].2, ToolClass::Read);
    }

    #[tokio::test]
    async fn unknown_and_document_tools_are_tool_errors_that_never_reach_the_host() {
        let host = Host::default();
        for name in ["rm_rf", "create_document"] {
            let result = json_of(
                reply(
                    &host,
                    json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":name,"arguments":{}}}),
                )
                .await,
            );
            assert_eq!(result["result"]["isError"], true, "{name}");
        }
        assert!(host.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn bad_params_methods_and_json_are_protocol_errors() {
        let host = Host::default();
        let no_name = json_of(
            reply(
                &host,
                json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{}}),
            )
            .await,
        );
        assert_eq!(no_name["error"]["code"], INVALID_PARAMS);
        let bad_arguments = json_of(
            reply(
                &host,
                json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"list_open_tabs","arguments":[1]}}),
            )
            .await,
        );
        assert_eq!(bad_arguments["error"]["code"], INVALID_PARAMS);
        let unknown = json_of(
            reply(
                &host,
                json!({"jsonrpc":"2.0","id":6,"method":"resources/list"}),
            )
            .await,
        );
        assert_eq!(unknown["error"]["code"], METHOD_NOT_FOUND);
        let wrong_version =
            json_of(reply(&host, json!({"jsonrpc":"1.0","id":7,"method":"ping"})).await);
        assert_eq!(wrong_version["error"]["code"], INVALID_REQUEST);
        let identity = ServerIdentity::new("1");
        let parse = json_of(handle_body(&host, &identity, b"{not json").await);
        assert_eq!(parse["error"]["code"], PARSE_ERROR);
        assert_eq!(parse["id"], Value::Null);
    }

    #[tokio::test]
    async fn notifications_are_accepted_and_batches_answer_each_request() {
        let host = Host::default();
        assert_eq!(
            reply(
                &host,
                json!({"jsonrpc":"2.0","method":"notifications/initialized"})
            )
            .await,
            Reply::Accepted
        );
        assert_eq!(
            reply(&host, json!({"jsonrpc":"2.0","id":9,"result":{}})).await,
            Reply::Accepted
        );
        let batch = json_of(
            reply(
                &host,
                json!([
                    {"jsonrpc":"2.0","method":"notifications/initialized"},
                    {"jsonrpc":"2.0","id":1,"method":"ping"},
                    {"jsonrpc":"2.0","id":2,"method":"nope"}
                ]),
            )
            .await,
        );
        let batch = batch.as_array().unwrap();
        assert_eq!(batch.len(), 2);
        assert_eq!(batch[0]["result"], json!({}));
        assert_eq!(batch[1]["error"]["code"], METHOD_NOT_FOUND);
        let empty = json_of(reply(&host, json!([])).await);
        assert_eq!(empty["error"]["code"], INVALID_REQUEST);
    }
}
