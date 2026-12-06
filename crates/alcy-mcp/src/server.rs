//! Loopback listener for the MCP server (ADR 0083): a minimal HTTP/1.1
//! reader, one request per connection. Every request is checked before any
//! tool runs: path, `Origin` and `Host` (browsers and DNS rebinding), the
//! bearer token, the method, the content type and the size.

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use alcy_app::AgentToolHost;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{Semaphore, watch};

use crate::protocol::{Reply, ServerIdentity, handle_body};

pub const MCP_PATH: &str = "/mcp";
pub const MAX_BODY_BYTES: usize = 1024 * 1024;
pub const MAX_HEADER_BYTES: usize = 16 * 1024;
pub const MAX_CONNECTIONS: usize = 16;
/// Time a client has to send the whole request.
const READ_TIMEOUT: Duration = Duration::from_secs(10);

/// A running server. Dropping it, or calling `stop`, closes the listener and
/// ends the calls in progress.
pub struct McpServerHandle {
    port: u16,
    shutdown: watch::Sender<bool>,
    accepting: Option<tokio::task::JoinHandle<()>>,
}

impl McpServerHandle {
    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn stop(&self) {
        let _ = self.shutdown.send(true);
    }

    /// Stops and waits until the port is free again, so it can be bound at once.
    pub async fn shutdown(mut self) {
        self.stop();
        if let Some(accepting) = self.accepting.take() {
            let _ = accepting.await;
        }
    }
}

impl Drop for McpServerHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Binds `127.0.0.1:port` (`0` picks a free port, for tests) and serves until
/// the handle is stopped or dropped. Must run inside a tokio runtime.
pub async fn start_mcp_server<H>(
    port: u16,
    token: String,
    host: Arc<H>,
    identity: Arc<ServerIdentity>,
) -> std::io::Result<McpServerHandle>
where
    H: AgentToolHost + Send + Sync + 'static,
{
    let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))).await?;
    let port = listener.local_addr()?.port();
    let (shutdown, stopped) = watch::channel(false);
    let context = Arc::new(Context {
        port,
        token,
        host,
        identity,
        slots: Semaphore::new(MAX_CONNECTIONS),
    });
    let accepting = tokio::spawn(accept_loop(listener, context, stopped));
    Ok(McpServerHandle {
        port,
        shutdown,
        accepting: Some(accepting),
    })
}

struct Context<H> {
    port: u16,
    token: String,
    host: Arc<H>,
    identity: Arc<ServerIdentity>,
    slots: Semaphore,
}

async fn accept_loop<H>(
    listener: TcpListener,
    context: Arc<Context<H>>,
    mut stopped: watch::Receiver<bool>,
) where
    H: AgentToolHost + Send + Sync + 'static,
{
    loop {
        let stream = tokio::select! {
            accepted = listener.accept() => match accepted {
                Ok((stream, _)) => stream,
                // Out of descriptors or an aborted handshake: keep listening.
                Err(_) => {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    continue;
                }
            },
            _ = stopped.changed() => return,
        };
        let context = Arc::clone(&context);
        let mut stopped = stopped.clone();
        tokio::spawn(async move {
            tokio::select! {
                _ = serve_connection(stream, &context) => {}
                _ = stopped.changed() => {}
            }
        });
    }
}

async fn serve_connection<H>(mut stream: TcpStream, context: &Context<H>)
where
    H: AgentToolHost + Send + Sync + 'static,
{
    let Ok(_slot) = context.slots.try_acquire() else {
        let _ = write_status(&mut stream, 503, "Service Unavailable", &[]).await;
        return;
    };
    let request = match tokio::time::timeout(READ_TIMEOUT, read_request(&mut stream)).await {
        Ok(Ok(request)) => request,
        Ok(Err(status)) => {
            let _ = write_status(&mut stream, status.0, status.1, &[]).await;
            return;
        }
        Err(_) => {
            let _ = write_status(&mut stream, 408, "Request Timeout", &[]).await;
            return;
        }
    };
    if let Err((code, reason, headers)) = check(&request, context) {
        let _ = write_status(&mut stream, code, reason, headers).await;
        return;
    }
    let (mut reader, mut writer) = stream.into_split();
    // A client that goes away ends the call: dropping it cancels the wait in
    // the window.
    let closed = async {
        let mut byte = [0u8; 1];
        loop {
            match reader.read(&mut byte).await {
                Ok(0) | Err(_) => return,
                Ok(_) => {}
            }
        }
    };
    let reply = tokio::select! {
        reply = handle_body(&*context.host, &context.identity, &request.body) => reply,
        _ = closed => return,
    };
    let _ = match reply {
        Reply::Json(value) => {
            let body = value.to_string();
            write_response(
                &mut writer,
                200,
                "OK",
                &[("Content-Type", "application/json")],
                body.as_bytes(),
            )
            .await
        }
        Reply::Accepted => write_response(&mut writer, 202, "Accepted", &[], b"").await,
    };
}

#[derive(Debug, Default)]
struct HttpRequest {
    method: String,
    path: String,
    /// Lowercase names.
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl HttpRequest {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
    }
}

type Status = (u16, &'static str);

async fn read_request(stream: &mut TcpStream) -> Result<HttpRequest, Status> {
    const BAD_REQUEST: Status = (400, "Bad Request");
    let mut buffer = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let header_end = loop {
        if let Some(end) = find_header_end(&buffer) {
            break end;
        }
        if buffer.len() > MAX_HEADER_BYTES {
            return Err((431, "Request Header Fields Too Large"));
        }
        let read = stream.read(&mut chunk).await.map_err(|_| BAD_REQUEST)?;
        if read == 0 {
            return Err(BAD_REQUEST);
        }
        buffer.extend_from_slice(&chunk[..read]);
    };
    if header_end > MAX_HEADER_BYTES {
        return Err((431, "Request Header Fields Too Large"));
    }
    let head = std::str::from_utf8(&buffer[..header_end]).map_err(|_| BAD_REQUEST)?;
    let mut lines = head.split("\r\n");
    let mut request_line = lines.next().unwrap_or_default().split(' ');
    let mut request = HttpRequest {
        method: request_line.next().unwrap_or_default().to_string(),
        path: request_line.next().unwrap_or_default().to_string(),
        ..HttpRequest::default()
    };
    if !request_line
        .next()
        .is_some_and(|version| version.starts_with("HTTP/1."))
    {
        return Err(BAD_REQUEST);
    }
    for line in lines.filter(|line| !line.is_empty()) {
        let (name, value) = line.split_once(':').ok_or(BAD_REQUEST)?;
        request
            .headers
            .push((name.trim().to_ascii_lowercase(), value.trim().to_string()));
    }
    if request.header("transfer-encoding").is_some() {
        return Err((411, "Length Required"));
    }
    let length = match request.header("content-length") {
        Some(value) => value.parse::<usize>().map_err(|_| BAD_REQUEST)?,
        None => 0,
    };
    if length > MAX_BODY_BYTES {
        return Err((413, "Content Too Large"));
    }
    let mut body = buffer.split_off(header_end + 4);
    if body.len() > length {
        body.truncate(length);
    }
    while body.len() < length {
        let read = stream.read(&mut chunk).await.map_err(|_| BAD_REQUEST)?;
        if read == 0 {
            return Err(BAD_REQUEST);
        }
        let wanted = (length - body.len()).min(read);
        body.extend_from_slice(&chunk[..wanted]);
    }
    request.body = body;
    Ok(request)
}

fn find_header_end(bytes: &[u8]) -> Option<usize> {
    bytes.windows(4).position(|window| window == b"\r\n\r\n")
}

type Refusal = (u16, &'static str, &'static [(&'static str, &'static str)]);

fn check<H>(request: &HttpRequest, context: &Context<H>) -> Result<(), Refusal> {
    let path = request.path.split('?').next().unwrap_or_default();
    if path != MCP_PATH {
        return Err((404, "Not Found", &[]));
    }
    // Command-line clients send no Origin; browsers always do on these requests.
    if request.header("origin").is_some() {
        return Err((403, "Forbidden", &[]));
    }
    let host_ok = request.header("host").is_some_and(|host| {
        let port = context.port.to_string();
        [format!("127.0.0.1:{port}"), format!("localhost:{port}")]
            .iter()
            .any(|allowed| host.eq_ignore_ascii_case(allowed))
    });
    if !host_ok {
        return Err((403, "Forbidden", &[]));
    }
    let token = request.header("authorization").and_then(|value| {
        value
            .strip_prefix("Bearer ")
            .or_else(|| value.strip_prefix("bearer "))
    });
    if !token.is_some_and(|token| same_secret(token.trim(), &context.token)) {
        return Err((401, "Unauthorized", &[("WWW-Authenticate", "Bearer")]));
    }
    if request.method != "POST" {
        return Err((405, "Method Not Allowed", &[("Allow", "POST")]));
    }
    let json = request.header("content-type").is_some_and(|value| {
        value
            .split(';')
            .next()
            .is_some_and(|media| media.trim().eq_ignore_ascii_case("application/json"))
    });
    if !json {
        return Err((415, "Unsupported Media Type", &[]));
    }
    Ok(())
}

/// Compares without stopping at the first different byte.
fn same_secret(given: &str, expected: &str) -> bool {
    let (given, expected) = (given.as_bytes(), expected.as_bytes());
    if given.len() != expected.len() || expected.is_empty() {
        return false;
    }
    given
        .iter()
        .zip(expected)
        .fold(0u8, |difference, (a, b)| difference | (a ^ b))
        == 0
}

async fn write_status(
    stream: &mut TcpStream,
    code: u16,
    reason: &str,
    headers: &[(&str, &str)],
) -> std::io::Result<()> {
    write_response(stream, code, reason, headers, b"").await
}

async fn write_response<W: AsyncWriteExt + Unpin>(
    writer: &mut W,
    code: u16,
    reason: &str,
    headers: &[(&str, &str)],
    body: &[u8],
) -> std::io::Result<()> {
    let mut head = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    for (name, value) in headers {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    head.push_str("\r\n");
    writer.write_all(head.as_bytes()).await?;
    writer.write_all(body).await?;
    writer.flush().await?;
    writer.shutdown().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_compare_by_value_and_length() {
        assert!(same_secret("abc", "abc"));
        assert!(!same_secret("abd", "abc"));
        assert!(!same_secret("ab", "abc"));
        assert!(!same_secret("", ""));
    }
}
