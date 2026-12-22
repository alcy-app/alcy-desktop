//! Downloads real packages from esm.sh and runs them in the script sandbox.
//! Ignored by default (network); run with `cargo test -p alcy-script-packages -- --ignored`.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use alcy_script_packages::{PackageCache, esm_sh_client, fetch_from_esm_sh, resolve_packages};
use alcy_scripting::{
    ScriptInput, ScriptIteration, ScriptPhase, ScriptRequest, npm_requests, run_script,
};

/// Runs `source` with the packages it requires and returns its console.
async fn run(source: &str) -> Result<Vec<String>, String> {
    static COUNTER: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "alcy-esm-sh-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let client = esm_sh_client().unwrap();
    let packages = resolve_packages(&npm_requests(source), &PackageCache::new(&dir), |path| {
        let client = client.clone();
        async move { fetch_from_esm_sh(&client, &path).await }
    })
    .await;
    let _ = std::fs::remove_dir_all(dir);
    let input = ScriptInput {
        info: Default::default(),
        cookies: Vec::new(),
        request: ScriptRequest {
            grpc: None,
            websocket: None,
            url: "https://example.com".to_string(),
            method: "get".to_string(),
            body: String::new(),
            headers: Vec::new(),
        },
        response: None,
        environment: Vec::new(),
        collection: None,
        folder: None,
        local: Vec::new(),
        runtime: Vec::new(),
        iteration: ScriptIteration::default(),
        packages: Arc::new(packages.map_err(|error| error.to_string())?),
    };
    run_script(ScriptPhase::PreRequest, source, &input)
        .map(|output| output.logs)
        .map_err(|error| error.message)
}

#[tokio::test]
#[ignore = "network: downloads from esm.sh"]
async fn runs_real_esm_sh_packages() {
    let source = r#"
        var dayjs = require('npm:dayjs@1.11.13');
        var uuid = require('npm:uuid@11.0.3');
        al.console.log(dayjs('2024-01-02').add(1, 'day').format('YYYY-MM-DD'));
        al.console.log(uuid.validate(uuid.v4()));
    "#;
    assert_eq!(run(source).await.unwrap(), ["2024-01-03", "true"]);
}

/// The versions the import writes in converted scripts, used as in the
/// source tools.
#[tokio::test]
#[ignore = "network: downloads from esm.sh"]
async fn runs_the_packages_of_converted_scripts() {
    let cases = [
        (
            "ajv",
            "const Ajv = require('npm:ajv@8.17.1'); const ajv = new Ajv(); const ok = ajv.compile({ type: 'object', required: ['a'] }); al.console.log(ok({ a: 1 }), ok({}));",
            "true false",
        ),
        (
            "tv4",
            "const tv4 = require('npm:tv4@1.3.0'); al.console.log(tv4.validate({ a: 1 }, { type: 'object', required: ['a'] }), tv4.validate({}, { required: ['a'] }));",
            "true false",
        ),
        (
            "cheerio",
            "const cheerio = require('npm:cheerio@1.0.0'); const $ = cheerio.load('<p class=\"a\">oi</p>'); al.console.log($('.a').text());",
            "oi",
        ),
        (
            "xml2js",
            "const xml2js = require('npm:xml2js@0.6.2'); xml2js.parseString('<a><b>1</b></a>', { async: false }, (error, out) => al.console.log(out.a.b[0]));",
            "1",
        ),
        (
            "csv-parse",
            "const { parse } = require('npm:csv-parse@5.5.6/sync'); al.console.log(parse('a,b\\n1,2', { columns: true })[0].b);",
            "2",
        ),
        (
            "nanoid",
            "const { nanoid } = require('npm:nanoid@5.0.9'); al.console.log(nanoid().length);",
            "21",
        ),
    ];
    let mut failures = Vec::new();
    for (name, source, expected) in cases {
        let result = run(source).await;
        if result.as_deref() != Ok(&[expected.to_string()]) {
            failures.push(format!("{name}: {result:?}"));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
