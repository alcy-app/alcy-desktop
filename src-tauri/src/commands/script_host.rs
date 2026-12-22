//! What a running script asks of the app: `al.sendRequest` and cookies. The
//! script runs on its own thread; its calls are served here, on the async
//! side, with the same executor and cookie jar as the request it belongs to.

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc as blocking;
use std::task::Poll;

use alcy_app::RequestExecutor;
use alcy_domain::{
    Authentication, BodyEncoding, BodyPayload, Endpoint, HeaderEntry, HttpMethod, ProtocolId,
    RawBodyLanguage, Request, RequestDocument, Response,
};
use alcy_rest::ReqwestRestExecutor;
use alcy_scripting::{
    ScriptError, ScriptHeader, ScriptHost, ScriptHttpRequest, ScriptHttpResponse, ScriptInput,
    ScriptOutput, ScriptPhase, ScriptReply, ScriptSegment, ScriptVariable, run_scripts,
};
use tokio::sync::mpsc;

use crate::commands::cookie_jar::CookieJar;
use crate::commands::execute_rest_request::HttpMethodInput;
use crate::commands::scripting::status_text;

/// Largest response a script may receive from `al.sendRequest`.
const MAX_SCRIPT_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

/// The transport and cookies of the request a script belongs to.
#[derive(Clone, Copy)]
pub(crate) struct ScriptNetwork<'a> {
    pub rest: &'a ReqwestRestExecutor,
    /// `None` when cookies are not kept, as in a run that does not share them.
    pub cookies: Option<&'a CookieJar>,
}

enum HostCall {
    Send(ScriptHttpRequest, ScriptReply),
    Cookies(String, blocking::Sender<Vec<ScriptVariable>>),
    SetCookie {
        url: String,
        name: String,
        value: String,
        done: blocking::Sender<Result<(), String>>,
    },
    RemoveCookie {
        url: String,
        name: Option<String>,
        done: blocking::Sender<Result<(), String>>,
    },
}

/// The script's end of the channel.
struct AppScriptHost {
    calls: mpsc::UnboundedSender<HostCall>,
    cancelled: Arc<AtomicBool>,
}

impl AppScriptHost {
    /// Asks the async side and waits; it never waits for the network here.
    fn ask<T>(&self, call: impl FnOnce(blocking::Sender<T>) -> HostCall) -> Option<T> {
        let (sender, receiver) = blocking::channel();
        self.calls.send(call(sender)).ok()?;
        receiver.recv().ok()
    }
}

fn interrupted() -> String {
    "a chamada foi interrompida".to_string()
}

impl ScriptHost for AppScriptHost {
    fn send(&self, request: ScriptHttpRequest, reply: ScriptReply) {
        // A dropped reply reports the interruption to the script by itself.
        let _ = self.calls.send(HostCall::Send(request, reply));
    }

    fn cookies(&self, url: &str) -> Vec<ScriptVariable> {
        self.ask(|reply| HostCall::Cookies(url.to_string(), reply))
            .unwrap_or_default()
    }

    fn set_cookie(&self, url: &str, name: &str, value: &str) -> Result<(), String> {
        self.ask(|done| HostCall::SetCookie {
            url: url.to_string(),
            name: name.to_string(),
            value: value.to_string(),
            done,
        })
        .unwrap_or_else(|| Err(interrupted()))
    }

    fn remove_cookie(&self, url: &str, name: Option<&str>) -> Result<(), String> {
        self.ask(|done| HostCall::RemoveCookie {
            url: url.to_string(),
            name: name.map(str::to_string),
            done,
        })
        .unwrap_or_else(|| Err(interrupted()))
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }
}

/// Stops the script when the future running it is dropped, which is how a
/// cancelled request ends.
struct CancelOnDrop(Arc<AtomicBool>);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

type InFlight<'a> = Vec<Pin<Box<dyn Future<Output = ()> + Send + 'a>>>;

/// Runs `segments` off the async workers and serves their calls until they end.
pub(crate) async fn run_segments(
    phase: ScriptPhase,
    segments: Vec<ScriptSegment>,
    input: ScriptInput,
    network: Option<ScriptNetwork<'_>>,
) -> Result<ScriptOutput, ScriptError> {
    let cancelled = Arc::new(AtomicBool::new(false));
    let _cancel = CancelOnDrop(cancelled.clone());
    let (calls, mut received) = mpsc::unbounded_channel();
    let host = Arc::new(AppScriptHost { calls, cancelled });
    let mut script =
        tauri::async_runtime::spawn_blocking(move || run_scripts(phase, &segments, &input, host));
    let mut in_flight: InFlight<'_> = Vec::new();
    loop {
        tokio::select! {
            result = &mut script => {
                return result.unwrap_or_else(|error| {
                    Err(ScriptError {
                        phase,
                        message: format!("falha ao executar o script: {error}"),
                        line: None,
                    })
                });
            }
            Some(call) = received.recv() => serve(call, network, &mut in_flight),
            // Drives the calls in flight; each one answers the script itself.
            () = std::future::poll_fn(|context| {
                in_flight.retain_mut(|call| call.as_mut().poll(context).is_pending());
                Poll::Pending
            }) => {}
        }
    }
}

fn serve<'a>(call: HostCall, network: Option<ScriptNetwork<'a>>, in_flight: &mut InFlight<'a>) {
    let jar = network.and_then(|network| network.cookies);
    let no_jar = || "cookies não estão disponíveis neste script".to_string();
    match call {
        HostCall::Send(request, reply) => match network {
            Some(network) => in_flight.push(Box::pin(async move {
                reply.send(send(request, network).await);
            })),
            None => reply.send(Err(
                "al.sendRequest não está disponível neste script".to_string()
            )),
        },
        HostCall::Cookies(url, reply) => {
            let _ = reply.send(jar.map(|jar| script_cookies(jar, &url)).unwrap_or_default());
        }
        HostCall::SetCookie {
            url,
            name,
            value,
            done,
        } => {
            let _ = done.send(
                jar.ok_or_else(no_jar)
                    .and_then(|jar| jar.set(&url, &name, &value)),
            );
        }
        HostCall::RemoveCookie { url, name, done } => {
            let _ = done.send(
                jar.ok_or_else(no_jar)
                    .and_then(|jar| jar.remove_for(&url, name.as_deref())),
            );
        }
    }
}

pub(crate) fn script_cookies(jar: &CookieJar, url: &str) -> Vec<ScriptVariable> {
    jar.pairs_for(url)
        .into_iter()
        .map(|(name, value)| ScriptVariable { name, value })
        .collect()
}

async fn send(
    call: ScriptHttpRequest,
    network: ScriptNetwork<'_>,
) -> Result<ScriptHttpResponse, String> {
    let mut request = build_request(call)?;
    if let Some(jar) = network.cookies {
        jar.apply_to(&mut request);
    }
    let response = network
        .rest
        .execute(&request)
        .await
        .map_err(|error| error.to_string())?;
    if let Some(jar) = network.cookies {
        jar.remember(request.endpoint.url(), &response);
    }
    if response.body.len() > MAX_SCRIPT_RESPONSE_BYTES {
        return Err(format!(
            "a resposta passa do limite de {} MiB para scripts",
            MAX_SCRIPT_RESPONSE_BYTES / (1024 * 1024)
        ));
    }
    Ok(script_response(response, request.endpoint.url()))
}

fn build_request(call: ScriptHttpRequest) -> Result<Request, String> {
    let method = HttpMethodInput::parse(&call.method.to_lowercase())
        .ok_or_else(|| format!("método não suportado: {}", call.method))?;
    let headers = call
        .headers
        .iter()
        .map(|header| HeaderEntry::new(&header.name, &header.value, true))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    let endpoint = Endpoint::new(call.url).map_err(|error| error.to_string())?;
    Ok(Request::new(
        endpoint,
        RequestDocument::new(ProtocolId::Rest, call.body),
        "",
        headers,
        Authentication::None,
    )
    .with_method(HttpMethod::from(method))
    .with_body_payload(BodyPayload::Raw {
        language: RawBodyLanguage::Text,
    }))
}

fn script_response(response: Response, requested_url: &str) -> ScriptHttpResponse {
    ScriptHttpResponse {
        status: response.status_code,
        status_text: status_text(response.status_code).to_string(),
        time_ms: response.duration_ms,
        size_bytes: response.size_bytes,
        url: response
            .final_url
            .unwrap_or_else(|| requested_url.to_string()),
        headers: response
            .headers
            .into_iter()
            .map(|header| ScriptHeader {
                name: header.name,
                value: header.value,
            })
            .collect(),
        body: match response.encoding {
            BodyEncoding::Text => Some(response.body),
            BodyEncoding::Base64 => None,
        },
    }
}
