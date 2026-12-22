//! Runs script segments in one interpreter: evaluates each, waits for its
//! promises, timers and HTTP calls, then reads the resulting state.

use std::cell::RefCell;
use std::path::Path;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use boa_engine::builtins::promise::{OperationType, Promise, PromiseState};
use boa_engine::context::HostHooks;
use boa_engine::job::SimpleJobExecutor;
use boa_engine::object::JsObject;
use boa_engine::object::builtins::JsPromise;
use boa_engine::{
    Context, JsError, JsNativeError, JsResult, JsString, JsValue, NativeFunction, Script, Source,
    js_string,
};

use crate::host::{ReplyMessage, ScriptHost, ScriptHttpRequest, ScriptReply};
use crate::{
    LOOP_ITERATION_LIMIT, MAX_SCRIPT_INPUT_BYTES, MAX_SCRIPT_OUTPUT_BYTES, MAX_SCRIPT_SOURCE_BYTES,
    PRELUDE, RECURSION_LIMIT, REQUIRE_PRELUDE, SCRIPT_THREAD_STACK_BYTES, STACK_SIZE_LIMIT,
    ScriptError, ScriptHeader, ScriptInput, ScriptOutput, ScriptPhase, host_json, packages,
    parse_state,
};

const LOOP_PRELUDE: &str = include_str!("js/loop.js");

/// Name of the user's code in error positions, unlike the app's own scripts.
const USER_SOURCE: &str = "script";

/// HTTP calls one execution may make, over all its segments.
const MAX_HTTP_CALLS: u64 = 10;
/// Time for everything a script waits for: promises, timers and HTTP calls.
const DEADLINE: Duration = Duration::from_secs(30);
/// How often a waiting script looks at the deadline and at cancellation.
const TICK: Duration = Duration::from_millis(20);

/// A script and where it comes from. Segments of one execution share `al`
/// but not their variables.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScriptSegment {
    /// Where an inherited script lives, for error messages; `None` for the
    /// request's own script.
    pub label: Option<String>,
    pub source: String,
}

impl ScriptSegment {
    pub fn own(source: impl Into<String>) -> Self {
        Self {
            label: None,
            source: source.into(),
        }
    }
}

/// Runs `segments` in order on their own thread, with a native stack large
/// enough for the interpreter (see [`SCRIPT_THREAD_STACK_BYTES`]), and waits.
pub fn run_scripts(
    phase: ScriptPhase,
    segments: &[ScriptSegment],
    input: &ScriptInput,
    host: Arc<dyn ScriptHost>,
) -> Result<ScriptOutput, ScriptError> {
    let fail = |message: String| ScriptError {
        phase,
        message,
        line: None,
    };
    let control = Control::default();
    std::thread::scope(|scope| {
        let (done, finished) = mpsc::channel::<()>();
        let (worker_control, worker_host) = (&control, host.clone());
        let worker = std::thread::Builder::new()
            .name("alcy-script".to_string())
            .stack_size(SCRIPT_THREAD_STACK_BYTES)
            .spawn_scoped(scope, move || {
                // Dropped when the script ends, even by a panic.
                let _done = done;
                execute(phase, segments, input, worker_host, worker_control)
            })
            .map_err(|error| fail(format!("falha ao iniciar o script: {error}")))?;
        let started = Instant::now();
        while finished.recv_timeout(TICK) == Err(RecvTimeoutError::Timeout) {
            if host.is_cancelled() {
                control.stop(&control.cancelled);
            } else if started.elapsed() >= DEADLINE {
                control.stop(&control.expired);
            }
        }
        worker
            .join()
            .unwrap_or_else(|_| Err(fail("o script terminou inesperadamente".to_string())))
    })
}

/// One text equivalent to running `segments` in order, for formats that hold
/// a single script per request.
pub fn join_segments(segments: &[ScriptSegment]) -> String {
    let filled: Vec<&ScriptSegment> = segments
        .iter()
        .filter(|segment| !segment.source.trim().is_empty())
        .collect();
    if let [only] = filled.as_slice() {
        return only.source.clone();
    }
    let needs_function = |source: &str| {
        std::thread::scope(|scope| {
            std::thread::Builder::new()
                .stack_size(SCRIPT_THREAD_STACK_BYTES)
                .spawn_scoped(scope, || {
                    let mut context = Context::default();
                    prepare(source, true, &mut context)
                        .is_ok_and(|prepared| prepared.is_async_function)
                })
                .ok()
                .and_then(|worker| worker.join().ok())
                .unwrap_or(false)
        })
    };
    filled
        .iter()
        .map(|segment| {
            let title = segment
                .label
                .as_deref()
                .map(|label| format!("// {}\n", label.replace(['\n', '\r'], " ")))
                .unwrap_or_default();
            if needs_function(&segment.source) {
                format!("{title}await (async () => {{\n{}\n}})();", segment.source)
            } else {
                format!("{title}{{\n{}\n}}", segment.source)
            }
        })
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// Shared by the script's thread and the one watching it.
#[derive(Default)]
struct Control {
    cancelled: AtomicBool,
    expired: AtomicBool,
    /// Breaks the interpreter's own promise loop.
    executor_stop: OnceLock<Box<dyn Fn() + Send + Sync>>,
}

impl Control {
    fn stop(&self, reason: &AtomicBool) {
        reason.store(true, Ordering::Relaxed);
        if let Some(stop) = self.executor_stop.get() {
            stop();
        }
    }

    fn interruption(&self) -> Option<String> {
        if self.cancelled.load(Ordering::Relaxed) {
            Some("execução cancelada".to_string())
        } else if self.expired.load(Ordering::Relaxed) {
            Some(format!(
                "o script passou do limite de {} segundos",
                DEADLINE.as_secs()
            ))
        } else {
            None
        }
    }
}

/// Promises rejected without a handler, which fail the script.
#[derive(Default)]
struct RejectionHooks {
    unhandled: RefCell<Vec<JsObject<Promise>>>,
}

impl HostHooks for RejectionHooks {
    fn promise_rejection_tracker(
        &self,
        promise: &JsObject<Promise>,
        operation: OperationType,
        _context: &mut Context,
    ) {
        let mut unhandled = self.unhandled.borrow_mut();
        match operation {
            OperationType::Reject => unhandled.push(promise.clone()),
            OperationType::Handle => {
                unhandled.retain(|known| !JsObject::equals(known, promise));
            }
        }
    }
}

/// Reached by the natives through the interpreter's context.
struct HostAccess {
    host: Arc<dyn ScriptHost>,
    replies: Sender<ReplyMessage>,
    calls: u64,
    started: Instant,
}

fn execute(
    phase: ScriptPhase,
    segments: &[ScriptSegment],
    input: &ScriptInput,
    host: Arc<dyn ScriptHost>,
    control: &Control,
) -> Result<ScriptOutput, ScriptError> {
    let fail = |message: String| ScriptError {
        phase,
        message,
        line: None,
    };
    let source_bytes: usize = segments.iter().map(|segment| segment.source.len()).sum();
    if source_bytes > MAX_SCRIPT_SOURCE_BYTES {
        return Err(fail(format!(
            "código excede o limite de {} KiB",
            MAX_SCRIPT_SOURCE_BYTES / 1024
        )));
    }

    // Body bytes bound context JSON from below. Reject oversized bodies before constructing a context that multiplies memory use only to reject it afterward.
    let raw_bodies_len = input.request.body.len()
        + input
            .response
            .as_ref()
            .and_then(|response| response.body.as_ref())
            .map_or(0, String::len);
    let host_json = (raw_bodies_len <= MAX_SCRIPT_INPUT_BYTES)
        .then(|| host_json(phase, input))
        .filter(|json| json.len() <= MAX_SCRIPT_INPUT_BYTES)
        .ok_or_else(|| {
            fail(format!(
                "contexto excede o limite de {} MiB",
                MAX_SCRIPT_INPUT_BYTES / (1024 * 1024)
            ))
        })?;

    let loader = Rc::new(packages::PackageLoader::new(input.packages.clone()));
    let executor = Rc::new(SimpleJobExecutor::new());
    let stop = executor.get_cancellation_token();
    let _ = control
        .executor_stop
        .set(Box::new(move || stop.store(true, Ordering::Relaxed)));
    let hooks = Rc::new(RejectionHooks::default());
    let mut context = Context::builder()
        .module_loader(loader.clone())
        .job_executor(executor)
        .host_hooks(hooks.clone())
        .build()
        .map_err(|error| fail(error.to_string()))?;
    let _active_loader = packages::ActiveLoader::set(loader);
    let (replies, received) = mpsc::channel();
    context.insert_data(HostAccess {
        host,
        replies,
        calls: 0,
        started: Instant::now(),
    });
    let limits = context.runtime_limits_mut();
    limits.set_loop_iteration_limit(LOOP_ITERATION_LIMIT);
    limits.set_recursion_limit(RECURSION_LIMIT);
    limits.set_stack_size_limit(STACK_SIZE_LIMIT);

    let host_literal = serde_json::Value::String(host_json).to_string();
    let setup = |context: &mut Context| -> JsResult<()> {
        packages::register_natives(context)?;
        register_natives(context)?;
        context.eval(Source::from_bytes(&format!(
            "var __hostJson = {host_literal};"
        )))?;
        for prelude in [REQUIRE_PRELUDE, LOOP_PRELUDE, PRELUDE] {
            context.eval(Source::from_bytes(prelude))?;
        }
        Ok(())
    };
    setup(&mut context).map_err(|error| fail(describe(&error, &mut context).0))?;

    let alone = segments
        .iter()
        .filter(|segment| !segment.source.trim().is_empty())
        .count()
        == 1;
    for segment in segments {
        if segment.source.trim().is_empty() {
            continue;
        }
        let result = run_segment(segment, alone, &mut context, &hooks, &received, control);
        // `skipRequest` ends the script by throwing; that is not a failure.
        if skipped(&mut context) {
            break;
        }
        result.map_err(|failure| {
            let (message, line) = match failure {
                Failure::Thrown(error) => describe(&error, &mut context),
                Failure::Interrupted(message) => (message, None),
            };
            let place = match (&segment.label, line) {
                (Some(label), Some(line)) => format!(" ({label}, linha {line})"),
                (Some(label), None) => format!(" ({label})"),
                (None, Some(line)) => format!(" (linha {line})"),
                (None, None) => String::new(),
            };
            ScriptError {
                phase,
                message: format!("{message}{place}"),
                line,
            }
        })?;
    }

    let state = context
        .eval(Source::from_bytes("al.__state()"))
        .map_err(|error| fail(describe(&error, &mut context).0))?;
    let state_json = state
        .as_string()
        .map(|s| s.to_std_string_escaped())
        .ok_or_else(|| fail("estado do script inválido".to_string()))?;
    if state_json.len() > MAX_SCRIPT_OUTPUT_BYTES {
        return Err(fail(format!(
            "resultado excede o limite de {} MiB",
            MAX_SCRIPT_OUTPUT_BYTES / (1024 * 1024)
        )));
    }
    parse_state(&state_json).ok_or_else(|| fail("estado do script inválido".to_string()))
}

enum Failure {
    Thrown(JsError),
    Interrupted(String),
}

impl From<JsError> for Failure {
    fn from(error: JsError) -> Self {
        Self::Thrown(error)
    }
}

struct Prepared {
    script: Script,
    is_async_function: bool,
}

/// Parses a segment, giving it its own scope when it shares the interpreter
/// with others, and an async function when it uses `await` or `return` at the
/// top level. Wrappers add nothing before the first line, so lines still match.
fn prepare(source: &str, alone: bool, context: &mut Context) -> JsResult<Prepared> {
    let mut parse = |text: &str, is_async_function: bool| {
        let source = Source::from_bytes(text).with_path(Path::new(USER_SOURCE));
        Script::parse(source, None, context).map(|script| Prepared {
            script,
            is_async_function,
        })
    };
    let plain = if alone {
        source.to_string()
    } else {
        format!("{{{source}\n}}")
    };
    let function = format!("(async function () {{{source}\n}})()");
    // `await (…)` is also a valid call to a function named `await`, so a
    // script with the word is read as an async function first.
    if mentions_await(source) {
        parse(&function, true).or_else(|error| parse(&plain, false).map_err(|_| error))
    } else {
        parse(&plain, false).or_else(|error| parse(&function, true).map_err(|_| error))
    }
}

fn mentions_await(source: &str) -> bool {
    let is_name = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    source.match_indices("await").any(|(at, word)| {
        !source[..at].ends_with(is_name) && !source[at + word.len()..].starts_with(is_name)
    })
}

fn run_segment(
    segment: &ScriptSegment,
    alone: bool,
    context: &mut Context,
    hooks: &RejectionHooks,
    received: &Receiver<ReplyMessage>,
    control: &Control,
) -> Result<(), Failure> {
    let prepared = prepare(&segment.source, alone, context)?;
    // A rejection of the wrapping function is reported by the hook.
    prepared.script.evaluate(context)?;
    settle(context, hooks, received, control)
}

/// Waits until nothing the script started is pending.
fn settle(
    context: &mut Context,
    hooks: &RejectionHooks,
    received: &Receiver<ReplyMessage>,
    control: &Control,
) -> Result<(), Failure> {
    loop {
        context.run_jobs()?;
        if let Some(message) = control.interruption() {
            return Err(Failure::Interrupted(message));
        }
        let rejected = hooks.unhandled.borrow_mut().drain(..).next();
        if let Some(promise) = rejected
            && let PromiseState::Rejected(reason) = JsPromise::from(promise).state()
        {
            return Err(Failure::Thrown(JsError::from_opaque(reason)));
        }
        let failure = call_loop("failure", &[], context)?;
        if let Some(failure) = failure.as_object() {
            let error = failure.get(js_string!("error"), context)?;
            return Err(Failure::Thrown(JsError::from_opaque(error)));
        }

        let next_timer = call_loop("next", &[], context)?.to_number(context)?;
        let waiting_calls = call_loop("calls", &[], context)?.to_number(context)?;
        if next_timer < 0.0 && waiting_calls == 0.0 {
            return Ok(());
        }
        let wait = if next_timer < 0.0 {
            TICK
        } else {
            // `min` first: a far timer would overflow the duration.
            Duration::from_secs_f64(next_timer.min(TICK.as_millis() as f64) / 1000.0)
        };
        if let Ok((id, result)) = received.recv_timeout(wait) {
            let (ok, text) = match result {
                Ok(response) => (true, response_json(&response)),
                Err(message) => (false, message),
            };
            let args = [
                JsValue::from(id as f64),
                JsValue::from(ok),
                JsValue::from(JsString::from(text)),
            ];
            call_loop("reply", &args, context)?;
        }
        call_loop("fire", &[], context)?;
    }
}

fn call_loop(method: &str, args: &[JsValue], context: &mut Context) -> JsResult<JsValue> {
    let target = context.global_object().get(js_string!("__loop"), context)?;
    let object = target.to_object(context)?;
    let function = object.get(JsString::from(method), context)?;
    let function = function
        .as_callable()
        .ok_or_else(|| JsNativeError::error().with_message("runtime do script alterado"))?;
    function.call(&target, args, context)
}

fn skipped(context: &mut Context) -> bool {
    context
        .eval(Source::from_bytes("al.__skipped()"))
        .is_ok_and(|value| value.to_boolean())
}

/// The message of an error and the line of the segment it comes from.
fn describe(error: &JsError, context: &mut Context) -> (String, Option<u32>) {
    // The stack starts at the innermost call; the text above it may carry the
    // position of an outer one.
    let text = error.to_string();
    let mut lines = text.lines();
    let headline = lines.next().unwrap_or_default();
    let line = lines
        .find_map(user_line)
        .or_else(|| user_line(headline))
        .or_else(|| syntax_line(headline));
    let message = match error.try_native(context) {
        Ok(native) => without_position(&native.to_string()).to_string(),
        Err(_) => error
            .as_opaque()
            .map(|value| match value.as_object() {
                // Thrown errors read as `Name: message`.
                Some(_) => value
                    .to_string(context)
                    .map(|text| text.to_std_string_escaped())
                    .unwrap_or_else(|_| value.display().to_string()),
                None => value.display().to_string(),
            })
            .unwrap_or_else(|| "erro desconhecido".to_string()),
    };
    (message, line)
}

/// Line in an error text or stack entry, such as `at name (script:3:5)`.
fn user_line(entry: &str) -> Option<u32> {
    let (_, position) = entry.rsplit_once(&format!("({USER_SOURCE}:"))?;
    position.split(':').next()?.parse().ok()
}

/// Line in a parser error, such as `unexpected token ';' at line 1, col 10`.
fn syntax_line(message: &str) -> Option<u32> {
    let (_, position) = message
        .starts_with("SyntaxError")
        .then(|| message.rsplit_once(" at line "))??;
    position.split(',').next()?.parse().ok()
}

/// Boa ends native error texts with their position: ` (script:3:5)`.
fn without_position(message: &str) -> &str {
    match message.rsplit_once(" (") {
        Some((text, position))
            if position.starts_with(&format!("{USER_SOURCE}:"))
                || position.starts_with("unknown at ")
                || position.starts_with("eval at ")
                || position.starts_with("native") =>
        {
            text
        }
        _ => message,
    }
}

fn response_json(response: &crate::ScriptHttpResponse) -> String {
    let headers: Vec<_> = response
        .headers
        .iter()
        .map(|header| serde_json::json!({ "name": header.name, "value": header.value }))
        .collect();
    serde_json::json!({
        "status": response.status,
        "statusText": response.status_text,
        "time": response.time_ms,
        "size": response.size_bytes,
        "url": response.url,
        "headers": headers,
        "body": response.body,
    })
    .to_string()
}

/// Sources evaluated only by the scripts that use them.
fn asset(name: &str) -> Option<&'static str> {
    match name {
        "expect" => Some(include_str!("js/expect.js")),
        "json-schema" => Some(include_str!("js/json-schema.js")),
        "compat-sdk" => Some(include_str!("js/compat-sdk.js")),
        "compat-postman" => Some(include_str!("js/compat-postman.js")),
        "compat-bruno" => Some(include_str!("js/compat-bruno.js")),
        _ => None,
    }
}

fn text_argument(args: &[JsValue], index: usize, context: &mut Context) -> JsResult<String> {
    Ok(args
        .get(index)
        .cloned()
        .unwrap_or_default()
        .to_string(context)?
        .to_std_string_escaped())
}

fn native_error(message: impl Into<String>) -> JsError {
    JsNativeError::error().with_message(message.into()).into()
}

fn register_natives(context: &mut Context) -> JsResult<()> {
    let natives: [(&str, usize, NativeFunction); 4] = [
        (
            "__scriptAsset",
            1,
            NativeFunction::from_copy_closure(|_, args, context| {
                let name = text_argument(args, 0, context)?;
                asset(&name)
                    .map(|source| JsValue::from(JsString::from(source)))
                    .ok_or_else(|| native_error(format!("recurso desconhecido: {name}")))
            }),
        ),
        (
            "__now",
            0,
            NativeFunction::from_copy_closure(|_, _, context| {
                let access = host_access(context)?;
                Ok(JsValue::from(
                    access.started.elapsed().as_secs_f64() * 1000.0,
                ))
            }),
        ),
        (
            "__sendRequest",
            2,
            NativeFunction::from_copy_closure(|_, args, context| {
                let id = args
                    .first()
                    .cloned()
                    .unwrap_or_default()
                    .to_length(context)?;
                let request = text_argument(args, 1, context)?;
                let request = parse_request(&request)
                    .ok_or_else(|| native_error("al.sendRequest: requisição inválida"))?;
                if request.url.trim().is_empty() {
                    return Err(native_error("al.sendRequest: informe a URL"));
                }
                let access = host_access(context)?;
                if access.calls >= MAX_HTTP_CALLS {
                    return Err(native_error(format!(
                        "al.sendRequest: limite de {MAX_HTTP_CALLS} chamadas por script"
                    )));
                }
                access.calls += 1;
                let reply = ScriptReply::new(id, access.replies.clone());
                access.host.send(request, reply);
                Ok(JsValue::undefined())
            }),
        ),
        (
            "__cookies",
            1,
            NativeFunction::from_copy_closure(|_, args, context| {
                let command = text_argument(args, 0, context)?;
                let host = host_access(context)?.host.clone();
                run_cookie_command(&command, host.as_ref())
                    .map(|text| JsValue::from(JsString::from(text)))
                    .map_err(native_error)
            }),
        ),
    ];
    for (name, length, function) in natives {
        context.register_global_builtin_callable(JsString::from(name), length, function)?;
    }
    Ok(())
}

fn host_access(context: &mut Context) -> JsResult<&mut HostAccess> {
    context
        .host_defined_mut()
        .get_mut::<HostAccess>()
        .ok_or_else(|| native_error("recurso indisponível no script"))
}

fn parse_request(json: &str) -> Option<ScriptHttpRequest> {
    let value: serde_json::Value = serde_json::from_str(json).ok()?;
    let text = |value: &serde_json::Value, key: &str| {
        value.get(key).and_then(|v| v.as_str()).map(str::to_string)
    };
    Some(ScriptHttpRequest {
        url: text(&value, "url")?,
        method: text(&value, "method")?,
        body: text(&value, "body")?,
        headers: value
            .get("headers")?
            .as_array()?
            .iter()
            .map(|header| {
                Some(ScriptHeader {
                    name: text(header, "name")?,
                    value: text(header, "value")?,
                })
            })
            .collect::<Option<_>>()?,
    })
}

fn run_cookie_command(json: &str, host: &dyn ScriptHost) -> Result<String, String> {
    let invalid = || "cookie inválido".to_string();
    let value: serde_json::Value = serde_json::from_str(json).map_err(|_| invalid())?;
    let text = |key: &str| value.get(key).and_then(|v| v.as_str());
    let url = text("url").ok_or_else(invalid)?;
    match text("op") {
        Some("list") => {
            let cookies: Vec<_> = host
                .cookies(url)
                .iter()
                .map(|cookie| serde_json::json!({ "name": cookie.name, "value": cookie.value }))
                .collect();
            Ok(serde_json::Value::Array(cookies).to_string())
        }
        Some("set") => host
            .set_cookie(
                url,
                text("name").ok_or_else(invalid)?,
                text("value").ok_or_else(invalid)?,
            )
            .map(|()| String::new()),
        Some("remove") => host
            .remove_cookie(url, text("name"))
            .map(|()| String::new()),
        _ => Err(invalid()),
    }
}
