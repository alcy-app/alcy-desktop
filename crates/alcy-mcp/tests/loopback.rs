//! The MCP server over a real loopback socket: the checks before any tool
//! runs, a full call and a client that leaves while a call waits.

use std::future::Future;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use alcy_app::{AgentToolHost, ToolCall, ToolOutcome};
use alcy_mcp::{MAX_BODY_BYTES, ServerIdentity, start_mcp_server};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::Notify;

const TOKEN: &str = "test-token-0123456789";

#[derive(Default)]
struct Host {
    calls: AtomicUsize,
    /// `send_request` waits here, like a call waiting for approval.
    release: Notify,
    dropped: Arc<AtomicUsize>,
}

struct DropFlag(Arc<AtomicUsize>);

impl Drop for DropFlag {
    fn drop(&mut self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

impl AgentToolHost for Host {
    fn call(&self, call: &ToolCall<'_>) -> impl Future<Output = ToolOutcome> + Send {
        self.calls.fetch_add(1, Ordering::SeqCst);
        let waits = call.name == "send_request";
        let flag = DropFlag(Arc::clone(&self.dropped));
        let name = call.name.to_string();
        async move {
            let _flag = flag;
            if waits {
                self.release.notified().await;
            }
            ToolOutcome {
                content: format!("ran {name}"),
                is_error: false,
            }
        }
    }
}

async fn server(host: Arc<Host>) -> (alcy_mcp::McpServerHandle, u16) {
    let handle = start_mcp_server(
        0,
        TOKEN.into(),
        host,
        Arc::new(ServerIdentity::new("0.0.0")),
    )
    .await
    .unwrap();
    let port = handle.port();
    (handle, port)
}

fn post(port: u16, body: &str, extra_headers: &[(&str, &str)]) -> String {
    let mut request = format!(
        "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {TOKEN}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\n",
        body.len()
    );
    for (name, value) in extra_headers {
        request.push_str(&format!("{name}: {value}\r\n"));
    }
    request.push_str("\r\n");
    request.push_str(body);
    request
}

async fn exchange(port: u16, raw: &str) -> (u16, String) {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    stream.write_all(raw.as_bytes()).await.unwrap();
    let mut response = Vec::new();
    stream.read_to_end(&mut response).await.unwrap();
    let response = String::from_utf8(response).unwrap();
    let status = response[9..12].parse().unwrap();
    let body = response
        .split_once("\r\n\r\n")
        .map(|(_, body)| body.to_string())
        .unwrap_or_default();
    (status, body)
}

fn call(name: &str) -> String {
    json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":name,"arguments":{}}})
        .to_string()
}

#[tokio::test]
async fn an_authorized_call_runs_and_answers_json() {
    let host = Arc::new(Host::default());
    let (_handle, port) = server(Arc::clone(&host)).await;
    let (status, body) = exchange(port, &post(port, &call("list_open_tabs"), &[])).await;
    assert_eq!(status, 200);
    let body: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(body["result"]["content"][0]["text"], "ran list_open_tabs");
    let (status, body) = exchange(
        port,
        &post(
            port,
            r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
            &[],
        ),
    )
    .await;
    assert_eq!((status, body.as_str()), (202, ""));
}

#[tokio::test]
async fn requests_are_refused_before_any_tool_runs() {
    let host = Arc::new(Host::default());
    let (_handle, port) = server(Arc::clone(&host)).await;
    let body = call("list_open_tabs");
    let good = post(port, &body, &[]);
    let cases = [
        (
            good.replace(&format!("Bearer {TOKEN}"), "Bearer wrong"),
            401,
        ),
        (
            good.replace(&format!("Authorization: Bearer {TOKEN}\r\n"), ""),
            401,
        ),
        (
            post(port, &body, &[("Origin", "https://evil.example")]),
            403,
        ),
        (
            good.replace(
                &format!("Host: 127.0.0.1:{port}"),
                &format!("Host: evil.example:{port}"),
            ),
            403,
        ),
        (good.replace("POST /mcp ", "POST /other "), 404),
        (good.replace("POST /mcp ", "PUT /mcp "), 405),
        (
            good.replace("Content-Type: application/json", "Content-Type: text/plain"),
            415,
        ),
        (
            format!(
                "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {TOKEN}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
                MAX_BODY_BYTES + 1
            ),
            413,
        ),
    ];
    for (raw, expected) in cases {
        let (status, _) = exchange(port, &raw).await;
        assert_eq!(status, expected, "{raw}");
    }
    let get = format!(
        "GET /mcp HTTP/1.1\r\nHost: localhost:{port}\r\nAuthorization: Bearer {TOKEN}\r\n\r\n"
    );
    assert_eq!(exchange(port, &get).await.0, 405);
    assert_eq!(host.calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_client_that_leaves_cancels_its_waiting_call() {
    let host = Arc::new(Host::default());
    let (_handle, port) = server(Arc::clone(&host)).await;
    let mut stream = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    stream
        .write_all(post(port, &call("send_request"), &[]).as_bytes())
        .await
        .unwrap();
    for _ in 0..100 {
        if host.calls.load(Ordering::SeqCst) == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(host.calls.load(Ordering::SeqCst), 1);
    assert_eq!(host.dropped.load(Ordering::SeqCst), 0);
    drop(stream);
    for _ in 0..100 {
        if host.dropped.load(Ordering::SeqCst) == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(host.dropped.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn stopping_the_server_closes_the_port() {
    let host = Arc::new(Host::default());
    let (handle, port) = server(Arc::clone(&host)).await;
    handle.shutdown().await;
    assert!(TcpStream::connect(("127.0.0.1", port)).await.is_err());
    // The same port can be bound again right away (settings saved twice).
    let again = start_mcp_server(port, TOKEN.into(), host, Arc::new(ServerIdentity::new("0")))
        .await
        .unwrap();
    assert_eq!(again.port(), port);
}
