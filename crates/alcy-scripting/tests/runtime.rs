//! Promises, timers, HTTP calls, inherited segments and the compatibility
//! APIs, run through the public interface.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use alcy_scripting::{
    NextRequest, OfflineHost, ScriptOutput, ScriptPhase, ScriptSegment, ScriptVariable,
    join_segments, run_scripts,
};

mod support;
use support::*;

fn pre(source: &str) -> ScriptOutput {
    run_with(
        ScriptPhase::PreRequest,
        source,
        &input(),
        Arc::new(EchoHost::default()),
    )
    .unwrap()
}

fn post(source: &str, body: &str) -> ScriptOutput {
    run_with(
        ScriptPhase::PostResponse,
        source,
        &answered(body),
        Arc::new(EchoHost::default()),
    )
    .unwrap()
}

fn failures(output: &ScriptOutput) -> Vec<String> {
    output
        .tests
        .iter()
        .filter(|test| !test.passed)
        .map(|test| format!("{}: {:?}", test.name, test.message))
        .collect()
}

fn value<'a>(variables: &'a [ScriptVariable], name: &str) -> Option<&'a str> {
    variables
        .iter()
        .find(|variable| variable.name == name)
        .map(|variable| variable.value.as_str())
}

#[test]
fn promises_timers_and_top_level_await_finish_before_the_state_is_read() {
    let out = pre("const wait = (ms) => new Promise((done) => setTimeout(done, ms));
        await wait(30);
        al.request.headers.set('X-A', '1');
        Promise.resolve('2').then((v) => al.request.headers.set('X-B', v));
        setTimeout((v) => al.request.headers.set('X-C', v), 10, '3');
        let ticks = 0;
        const timer = setInterval(() => { if (++ticks === 3) { clearInterval(timer); al.environment.set('ticks', ticks); } }, 1);");
    let names: Vec<_> = out
        .request
        .headers
        .iter()
        .map(|h| h.name.as_str())
        .collect();
    assert_eq!(names, ["Accept", "X-A", "X-B", "X-C"]);
    assert_eq!(value(&out.environment, "ticks"), Some("3"));
}

#[test]
fn a_parenthesized_await_is_not_a_function_call() {
    let out = pre("await (async () => { al.environment.set('x', 'ok'); })();");
    assert_eq!(value(&out.environment, "x"), Some("ok"));
}

#[test]
fn a_top_level_return_ends_only_its_segment() {
    let segments = [
        ScriptSegment {
            label: Some("coleção Loja".to_string()),
            source: "const a = 1; if (a) return; al.environment.set('never', 1);".to_string(),
        },
        ScriptSegment::own("const a = 2; al.environment.set('own', a);"),
    ];
    let out = run_scripts(
        ScriptPhase::PreRequest,
        &segments,
        &input(),
        Arc::new(OfflineHost),
    )
    .unwrap();
    assert_eq!(value(&out.environment, "never"), None);
    assert_eq!(value(&out.environment, "own"), Some("2"));
}

#[test]
fn errors_name_the_level_and_the_line() {
    let run = |source: &str| {
        run_scripts(
            ScriptPhase::PreRequest,
            &[
                ScriptSegment {
                    label: Some("pasta Pedidos".to_string()),
                    source: source.to_string(),
                },
                ScriptSegment::own("1"),
            ],
            &input(),
            Arc::new(OfflineHost),
        )
        .unwrap_err()
    };
    let error = run("const a = {};\n\na.nope.x;");
    assert!(error.message.contains("undefined"), "{}", error.message);
    assert!(
        error.message.contains("pasta Pedidos, linha 3"),
        "{}",
        error.message
    );
    assert_eq!(error.line, Some(3));
    let error = run("const a = 1;\nconst = 2;");
    assert_eq!(error.line, Some(2), "{}", error.message);
    let error = run("await null;\nthrow new Error('falhou');");
    assert!(error.message.contains("falhou"), "{}", error.message);
    assert!(error.message.contains("pasta Pedidos"), "{}", error.message);
}

#[test]
fn send_request_resolves_variables_and_logs_only_method_host_and_status() {
    let host = Arc::new(EchoHost::default());
    let out = run_with(
        ScriptPhase::PreRequest,
        "const response = await al.sendRequest({
            url: 'https://{{host}}/login?secret=s3cr3t', method: 'POST',
            headers: { Authorization: 'Bearer {{token}}' }, body: { user: 'ana' },
        });
        al.environment.set('token', response.json().token);
        al.sendRequest('https://{{host}}/missing', (error, res) => al.environment.set('late', res.status));",
        &input(),
        host.clone(),
    )
    .unwrap();
    assert_eq!(value(&out.environment, "token"), Some("new"));
    assert_eq!(value(&out.environment, "late"), Some("404"));
    let calls = host.calls.lock().unwrap();
    assert_eq!(calls[0].url, "https://api.example.com/login?secret=s3cr3t");
    assert_eq!(calls[0].method, "POST");
    assert_eq!(calls[0].body, r#"{"user":"ana"}"#);
    assert!(
        calls[0]
            .headers
            .contains(&header("Authorization", "Bearer abc"))
    );
    assert!(
        calls[0]
            .headers
            .contains(&header("Content-Type", "application/json"))
    );
    assert_eq!(
        out.logs,
        [
            "→ POST api.example.com 200 (5 ms)",
            "→ GET api.example.com 404 (5 ms)"
        ]
    );
}

#[test]
fn send_request_stops_at_the_call_limit() {
    let host = Arc::new(EchoHost::default());
    let error = run_with(
        ScriptPhase::PreRequest,
        "for (let i = 0; i < 50; i++) await al.sendRequest('https://a.example.com');",
        &input(),
        host.clone(),
    )
    .unwrap_err();
    assert!(error.message.contains("limite de 10"), "{}", error.message);
    assert_eq!(host.calls.lock().unwrap().len(), 10);
}

#[test]
fn cancelling_interrupts_a_waiting_call_and_an_endless_promise_chain() {
    for source in [
        "await al.sendRequest('https://slow.example.com');",
        "const again = () => Promise.resolve().then(again); again();",
        "setInterval(() => {}, 5);",
    ] {
        let host = Arc::new(EchoHost {
            hang: true,
            ..EchoHost::default()
        });
        let canceller = host.clone();
        let started = Instant::now();
        let stopper = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(200));
            canceller.cancelled.store(true, Ordering::Relaxed);
        });
        let error = run_with(ScriptPhase::PreRequest, source, &input(), host).unwrap_err();
        stopper.join().unwrap();
        assert!(error.message.contains("cancelada"), "{}", error.message);
        assert!(started.elapsed() < Duration::from_secs(5), "{source}");
    }
}

#[test]
fn an_unhandled_rejection_fails_the_script_and_a_handled_one_does_not() {
    let host = || Arc::new(OfflineHost);
    let error = run_with(
        ScriptPhase::PreRequest,
        "Promise.reject(new Error('sem tratamento'));",
        &input(),
        host(),
    )
    .unwrap_err();
    assert!(
        error.message.contains("sem tratamento"),
        "{}",
        error.message
    );
    let error = run_with(
        ScriptPhase::PreRequest,
        "setTimeout(() => { throw new Error('no timer'); }, 1);",
        &input(),
        host(),
    )
    .unwrap_err();
    assert!(error.message.contains("no timer"), "{}", error.message);
    run_with(
        ScriptPhase::PreRequest,
        "Promise.reject(new Error('x')).catch(() => {});
         try { await al.sendRequest('https://a.example.com'); } catch (e) { al.environment.set('e', e.message); }",
        &input(),
        host(),
    )
    .unwrap();
}

#[test]
fn async_tests_report_their_own_failure() {
    let out = post(
        "al.test('promessa ok', async () => { await null; al.expect(1).to.equal(1); });
         al.test('promessa falha', async () => { await null; al.expect(1).to.equal(2); });
         al.test('callback', (done) => setTimeout(done, 1));
         al.test('callback falha', (done) => setTimeout(() => done(new Error('erro')), 1));
         al.test('nunca termina', (done) => {});",
        "{}",
    );
    let passed: Vec<_> = out.tests.iter().map(|test| test.passed).collect();
    assert_eq!(passed, [true, false, true, false, false]);
    assert_eq!(out.tests[3].message.as_deref(), Some("erro"));
}

#[test]
fn skip_and_next_request_reach_the_host() {
    let segments = [
        ScriptSegment {
            label: Some("coleção".to_string()),
            source: "al.environment.set('a', 1); al.execution.skipRequest(); al.environment.set('b', 1);"
                .to_string(),
        },
        ScriptSegment::own("al.environment.set('c', 1);"),
    ];
    let out = run_scripts(
        ScriptPhase::PreRequest,
        &segments,
        &input(),
        Arc::new(OfflineHost),
    )
    .unwrap();
    assert!(out.skip_request);
    assert_eq!(out.changed_variables, ["a"]);
    let out = pre("al.execution.setNextRequest('Login');");
    assert_eq!(
        out.next_request,
        Some(NextRequest::Request("Login".to_string()))
    );
    assert_eq!(
        pre("al.execution.setNextRequest(null);").next_request,
        Some(NextRequest::EndIteration)
    );
    assert_eq!(pre("1").next_request, None);
}

#[test]
fn web_globals_match_their_usual_behavior() {
    let out = post(
        "al.test('globals', () => {
            al.expect(btoa('Alcy!')).to.equal('QWxjeSE=');
            al.expect(atob('QWxjeSE=')).to.equal('Alcy!');
            const url = new URL('../b?x=1&y=a%20b#h', 'https://u:p@example.com:8443/a/c/d');
            al.expect(url.href).to.equal('https://u:p@example.com:8443/a/b?x=1&y=a%20b#h'.replace('u:p@', ''));
            al.expect(url.searchParams.get('y')).to.equal('a b');
            url.searchParams.set('x', '2');
            al.expect(url.search).to.equal('?x=2&y=a+b');
            al.expect(new URLSearchParams({ a: 1, b: 'ç' }).toString()).to.equal('a=1&b=%C3%A7');
            al.expect(new TextDecoder().decode(new TextEncoder().encode('ação'))).to.equal('ação');
            al.expect(structuredClone({ a: [1] })).to.eql({ a: [1] });
        });",
        "{}",
    );
    assert_eq!(failures(&out), Vec::<String>::new());
}

#[test]
fn chai_and_response_assertions_work() {
    let out = post(
        "al.test('ok', () => {
            const data = al.response.json();
            al.expect(data).to.be.an('object').that.has.all.keys('id', 'tags');
            al.expect(data.tags).to.include('x').and.have.lengthOf(2);
            al.expect(data.id).to.be.a('number').and.to.be.within(1, 10);
            al.expect(() => { throw new TypeError('no'); }).to.throw(TypeError, 'no');
            al.expect(data).to.have.nested.property('tags[1]', 'y');
            al.expect(data).toHaveProperty('tags[1]', 'y');
            al.expect(3).not.toBe(4);
            al.response.to.have.jsonSchema({ type: 'object', required: ['id'], properties: { id: { type: 'integer' }, tags: { type: 'array', items: { type: 'string' } } } });
            al.response.to.not.have.status(500);
            al.response.to.have.responseTime.below(100);
            al.response.to.be.json;
        });
        al.test('schema', () => al.response.to.have.jsonSchema({ properties: { id: { type: 'string' } } }));",
        r#"{"id":7,"tags":["x","y"]}"#,
    );
    assert_eq!(out.tests.len(), 2);
    assert!(out.tests[0].passed, "{:?}", out.tests[0].message);
    let message = out.tests[1].message.as_deref().unwrap_or_default();
    assert!(message.contains("$.id deveria ser string"), "{message}");
}

#[test]
fn compat_postman_covers_the_request_side() {
    let host = Arc::new(EchoHost::default());
    let out = run_with(
        ScriptPhase::PreRequest,
        "const pm = al.compat('postman');
        const { headers } = pm.request;
        headers.upsert({ key: 'X-A', value: '1' });
        headers.add({ key: 'X-B', value: '2' });
        headers.remove('accept');
        pm.request.addHeader('X-C: 3');
        pm.test('request', () => {
            pm.expect(pm.request.method).to.equal('POST');
            pm.expect(pm.request.url.getHost()).to.equal('{{host}}');
            pm.expect(pm.request.url.getPath()).to.equal('/orders');
            pm.expect(pm.request.url.path).to.eql(['orders']);
            pm.expect(pm.request.url.query.get('a')).to.equal('1');
            pm.expect(pm.request.url.toString()).to.include('orders');
            pm.expect(JSON.parse(pm.request.body.raw).n).to.equal(1);
            pm.expect(pm.request.headers.toObject()).to.have.property('X-A', '1');
            pm.expect(pm.info.requestName).to.equal('Criar pedido');
            pm.expect(pm.info.eventName).to.equal('prerequest');
            pm.expect(pm.environment.name).to.equal('Local');
            pm.expect(pm.variables.replaceIn('{{host}}/{{$guid}}')).to.match(/^api\\.example\\.com\\/[0-9a-f-]{36}$/);
            pm.expect(pm.cookies.get('sid')).to.equal('s1');
            pm.expect(pm.response).to.be.undefined;
        });
        pm.request.url.addQueryParams('b=2');
        pm.request.body.update({ mode: 'urlencoded', urlencoded: [{ key: 'q', value: 'a b' }] });
        pm.globals.set('g', 'global');
        const key = 'dyn'; pm['environment'].set(key, { a: 1 });
        pm.sendRequest({
            url: { protocol: 'https', host: ['auth', 'example', 'com'], path: ['token'] }, method: 'POST',
            header: [{ key: 'X', value: '{{token}}' }],
            body: { mode: 'urlencoded', urlencoded: [{ key: 'grant', value: 'client' }] },
        }, function (err, res) {
            pm.expect(err).to.be.null;
            pm.environment.set('token', res.json().token);
            pm.environment.set('code', res.code);
        });",
        &input(),
        host.clone(),
    )
    .unwrap();
    assert_eq!(failures(&out), Vec::<String>::new());
    assert_eq!(out.request.url, "https://{{host}}/orders?a=1&b=2");
    assert_eq!(out.request.body, "q=a%20b");
    let names: Vec<_> = out
        .request
        .headers
        .iter()
        .map(|h| h.name.as_str())
        .collect();
    assert_eq!(names, ["X-A", "X-B", "X-C", "Content-Type"]);
    assert_eq!(value(&out.environment, "token"), Some("new"));
    assert_eq!(value(&out.environment, "code"), Some("200"));
    assert_eq!(value(&out.environment, "dyn"), Some(r#"{"a":1}"#));
    assert_eq!(value(&out.collection.unwrap(), "g"), Some("global"));
    let call = &host.calls.lock().unwrap()[0];
    assert_eq!(call.url, "https://auth.example.com/token");
    assert_eq!(call.body, "grant=client");
    assert!(call.headers.contains(&header("X", "abc")));
}

#[test]
fn compat_postman_covers_the_response_side_and_the_legacy_names() {
    let out = post(
        "const pm = al.compat('postman');
        pm.test('response', function () {
            pm.response.to.have.status(201);
            pm.response.to.have.status('Created');
            pm.response.to.have.header('Content-Type');
            pm.expect(pm.response.code).to.be.oneOf([200, 201]);
            pm.expect(pm.response.headers.get('content-type')).to.include('json');
            pm.expect(pm.response.responseTime).to.be.below(200);
            pm.expect(pm.response.json().id).to.eql(7);
        });
        const { tests, postman, responseBody, responseCode, xml2Json } = al.compat('postman-legacy');
        tests['legado ok'] = responseCode.code === 201 && JSON.parse(responseBody).id === 7;
        tests['legado falha'] = false;
        tests['xml'] = xml2Json('<a x=\"1\"><b>1</b><b>2</b><c/></a>').a.b.length === 2;
        postman.setEnvironmentVariable('old', 'x');
        postman.setNextRequest('Outro');",
        r#"{"id":7}"#,
    );
    let results: Vec<_> = out
        .tests
        .iter()
        .map(|test| (test.name.as_str(), test.passed))
        .collect();
    assert_eq!(
        results,
        [
            ("response", true),
            ("legado ok", true),
            ("legado falha", false),
            ("xml", true)
        ],
        "{:?}",
        failures(&out)
    );
    assert_eq!(value(&out.environment, "old"), Some("x"));
    assert_eq!(
        out.next_request,
        Some(NextRequest::Request("Outro".to_string()))
    );
}

#[test]
fn compat_insomnia_and_bruno_cover_their_names() {
    let out = post(
        "const insomnia = al.compat('insomnia');
        const { bru, req, res } = al.compat('bruno');
        insomnia.test('insomnia', () => {
            insomnia.expect(insomnia.response.code).to.equal(201);
            insomnia.expect(insomnia.response.json().items[0].id).to.equal(1);
            insomnia.baseEnvironment.set('base', '1');
        });
        al.test('bruno', () => {
            al.expect(res.status).to.equal(201);
            al.expect(res.getBody().items[0].id).to.equal(1);
            al.expect(res('items[0].id')).to.equal(1);
            al.expect(res.getHeader('Content-Type')).to.include('json');
            al.expect(req.getMethod()).to.equal('POST');
            al.expect(req.getBody().n).to.equal(1);
            al.expect(bru.getCollectionName()).to.equal('Loja');
            al.expect(bru.interpolate('{{host}}')).to.equal('api.example.com');
            al.expect(() => bru.getProcessEnv('X')).to.throw('bru.getProcessEnv');
        });
        bru.setVar('id', res.body.items[0].id);
        bru.setEnvVar('from', 'bruno');
        bru.runner.stopExecution();
        const answer = await bru.sendRequest({ url: 'https://a.example.com/x', method: 'GET' });
        bru.setEnvVar('sent', answer.data.token);
        try { await bru.sendRequest({ url: 'https://a.example.com/missing' }); } catch (e) { bru.setEnvVar('failed', e.response.status); }",
        r#"{"items":[{"id":1}]}"#,
    );
    assert_eq!(failures(&out), Vec::<String>::new());
    assert_eq!(value(&out.runtime, "id"), Some("1"));
    assert_eq!(value(&out.environment, "from"), Some("bruno"));
    assert_eq!(value(&out.environment, "sent"), Some("new"));
    assert_eq!(value(&out.environment, "failed"), Some("404"));
    assert_eq!(out.next_request, Some(NextRequest::StopRun));
}

#[test]
fn an_unknown_compat_api_fails_with_its_name() {
    let error = run_with(
        ScriptPhase::PreRequest,
        "al.compat('postman').naoExiste();",
        &input(),
        Arc::new(OfflineHost),
    )
    .unwrap_err();
    assert!(error.message.contains("pm.naoExiste"), "{}", error.message);
}

#[test]
fn joined_segments_run_like_the_separate_ones() {
    let segments = [
        ScriptSegment {
            label: Some("coleção Loja".to_string()),
            source: "const a = 1; if (a) return; // fim".to_string(),
        },
        ScriptSegment {
            label: Some("pasta".to_string()),
            source: "const a = await Promise.resolve(2); al.environment.set('p', a);".to_string(),
        },
        ScriptSegment::own("const a = 3; al.environment.set('r', a);"),
    ];
    let joined = join_segments(&segments);
    let out = pre(&joined);
    assert_eq!(value(&out.environment, "p"), Some("2"));
    assert_eq!(value(&out.environment, "r"), Some("3"));
    assert_eq!(join_segments(&segments[2..]), segments[2].source);
}

/// Prints the cost of each layer; run with `--nocapture` to read it.
#[test]
fn assertions_and_compat_stay_cheap() {
    for (name, source) in [
        ("vazio", "1"),
        ("expect", "al.expect(1).to.equal(1);"),
        ("compat", "al.compat('postman').environment.get('a');"),
    ] {
        let started = Instant::now();
        pre(source);
        println!("{name}: {:?}", started.elapsed());
    }
}
