//! Scripts as people write them in other tools, converted by the import and
//! run here. The expected results come from the documentation of each tool.

mod support;

use std::sync::Arc;

use alcy_collection_import::{ScriptDialect, translate};
use alcy_scripting::{NextRequest, ScriptOutput, ScriptPhase};
use support::*;

const BODY: &str = r#"{"id":7,"name":"Ada","token":"abc","items":[{"id":1,"tags":["a"]},{"id":2,"tags":[]}],"ok":true}"#;

fn before(dialect: ScriptDialect, source: &str) -> ScriptOutput {
    run(ScriptPhase::PreRequest, dialect, source)
}

fn after(dialect: ScriptDialect, source: &str) -> ScriptOutput {
    run(ScriptPhase::PostResponse, dialect, source)
}

fn run(phase: ScriptPhase, dialect: ScriptDialect, source: &str) -> ScriptOutput {
    let converted = translate(source, dialect).source;
    let input = match phase {
        ScriptPhase::PreRequest => input(),
        ScriptPhase::PostResponse => answered(BODY),
    };
    run_with(phase, &converted, &input, Arc::new(EchoHost::default()))
        .unwrap_or_else(|error| panic!("{}\n--- converted\n{converted}", error.message))
}

/// Every test of the output passed, and there are `count` of them.
fn assert_passed(output: &ScriptOutput, count: usize) {
    let failed: Vec<_> = output.tests.iter().filter(|test| !test.passed).collect();
    assert!(failed.is_empty(), "{failed:#?}");
    assert_eq!(output.tests.len(), count, "{:#?}", output.tests);
}

fn value<'a>(variables: &'a [alcy_scripting::ScriptVariable], name: &str) -> Option<&'a str> {
    variables
        .iter()
        .find(|variable| variable.name == name)
        .map(|variable| &*variable.value)
}

fn sent_header<'a>(output: &'a ScriptOutput, name: &str) -> Option<&'a str> {
    output
        .request
        .headers
        .iter()
        .find(|header| header.name.eq_ignore_ascii_case(name))
        .map(|header| &*header.value)
}

#[test]
fn postman_response_assertions() {
    let output = after(
        ScriptDialect::Postman,
        r#"
pm.test("Status code is 201", function () { pm.response.to.have.status(201); });
pm.test("Successful POST request", () => pm.expect(pm.response.code).to.be.oneOf([201, 202]));
pm.test("Status text", () => pm.response.to.have.status("Created"));
pm.test("Status name", () => pm.expect(pm.response.status).to.equal("Created"));
pm.test("Time", () => pm.expect(pm.response.responseTime).to.be.below(200));
pm.test("Header is present", () => pm.response.to.have.header("Content-Type"));
pm.test("Header value", () => pm.expect(pm.response.headers.get("content-type")).to.include("application/json"));
pm.test("Body matches string", () => pm.expect(pm.response.text()).to.include("Ada"));
pm.test("Properties", () => {
    const body = pm.response.json();
    pm.expect(body).to.be.an("object").that.has.all.keys("id", "name", "token", "items", "ok");
    pm.expect(body.items).to.be.an("array").that.is.not.empty;
    pm.expect(body.items[0]).to.have.property("tags").with.lengthOf(1);
    pm.expect(body.name).to.match(/^A/);
    pm.expect({ a: { b: 1 } }).to.deep.equal({ a: { b: 1 } });
});
pm.test("Success", () => { pm.response.to.be.success; pm.response.to.be.json; pm.response.to.not.be.error; });
pm.test("Schema", () => pm.response.to.have.jsonSchema({ type: "object", required: ["id"], properties: { id: { type: "number" } } }));
pm.test("Async", (done) => { setTimeout(() => { pm.expect(1).to.equal(1); done(); }, 5); });
"#,
    );
    assert_passed(&output, 12);
}

#[test]
fn postman_variables_in_every_scope() {
    let output = before(
        ScriptDialect::Postman,
        r#"
pm.environment.set("n", 5);
pm.environment.set("json", JSON.stringify({ a: 1 }));
pm.environment.unset("token");
pm.collectionVariables.set("c", pm.collectionVariables.get("shared") + "!");
pm.globals.set("g", "1");
pm.variables.set("local", "x");
const { environment: env } = pm;
env.set("seen", env.has("host") && !env.has("nope"));
pm.environment.set("url", pm.variables.replaceIn("https://{{host}}/{{local}}"));
"#,
    );
    let environment = output.environment.as_slice();
    assert_eq!(value(environment, "n"), Some("5"));
    assert_eq!(value(environment, "json"), Some(r#"{"a":1}"#));
    assert_eq!(value(environment, "token"), None);
    assert_eq!(value(environment, "seen"), Some("true"));
    assert_eq!(value(environment, "url"), Some("https://api.example.com/x"));
    let collection = output.collection.as_deref().unwrap();
    assert_eq!(value(collection, "c"), Some("c!"));
    assert_eq!(value(collection, "g"), Some("1"));
}

#[test]
fn postman_signs_and_changes_the_request() {
    let output = before(
        ScriptDialect::Postman,
        r#"
const headers = pm.request.headers;
headers.add({ key: "X-One", value: "1" });
headers.upsert({ key: "x-one", value: "2" });
pm.request.headers.add({ key: "X-Two", value: pm.request.method });
pm.request.addHeader("X-Three: 3");
pm.request.removeHeader("Accept");
const path = pm.request.url.getPath();
const signature = CryptoJS.HmacSHA256(path, "key").toString(CryptoJS.enc.Hex);
pm.request.headers.upsert({ key: "X-Signature", value: signature });
pm.request.url.addQueryParams([{ key: "b", value: "2" }]);
pm.request.body.raw = JSON.stringify(Object.assign(JSON.parse(pm.request.body.raw), { m: 2 }));
"#,
    );
    assert_eq!(sent_header(&output, "X-One"), Some("2"));
    assert_eq!(sent_header(&output, "X-Two"), Some("POST"));
    assert_eq!(sent_header(&output, "X-Three"), Some("3"));
    assert_eq!(sent_header(&output, "Accept"), None);
    assert_eq!(sent_header(&output, "X-Signature").unwrap().len(), 64);
    assert!(output.request.url.ends_with("/orders?a=1&b=2"));
    assert_eq!(output.request.body, r#"{"n":1,"m":2}"#);
}

#[test]
fn postman_renews_a_token_with_send_request() {
    let output = before(
        ScriptDialect::Postman,
        r#"
if (!pm.environment.get("missing")) {
    pm.sendRequest({
        url: "https://auth.test/token",
        method: "POST",
        header: { "Content-Type": "application/x-www-form-urlencoded" },
        body: { mode: "urlencoded", urlencoded: [{ key: "a", value: "1" }] }
    }, function (err, res) {
        pm.expect(err).to.be.null;
        pm.environment.set("token", res.json().token);
    });
}
const again = await pm.sendRequest("https://auth.test/again");
pm.environment.set("code", again.code);
"#,
    );
    assert_eq!(value(&output.environment, "token"), Some("new"));
    assert_eq!(value(&output.environment, "code"), Some("200"));
}

#[test]
fn postman_scripts_from_the_old_sandbox() {
    let output = after(
        ScriptDialect::Postman,
        r#"
var jsonData = JSON.parse(responseBody);
tests["Status code is 201"] = responseCode.code === 201;
tests["Body has name"] = responseBody.has("Ada");
tests["Fast"] = responseTime < 500;
tests["Content-Type is present"] = postman.getResponseHeader("Content-Type");
postman.setEnvironmentVariable("id", jsonData.id);
postman.setGlobalVariable("g", _.map(jsonData.items, "id").join());
postman.setNextRequest("Outra");
"#,
    );
    assert_passed(&output, 4);
    assert_eq!(value(&output.environment, "id"), Some("7"));
    assert_eq!(
        value(output.collection.as_deref().unwrap(), "g"),
        Some("1,2")
    );
    assert_eq!(
        output.next_request,
        Some(NextRequest::Request("Outra".to_string()))
    );
}

#[test]
fn postman_visualizer_does_not_stop_the_script() {
    let output = after(
        ScriptDialect::Postman,
        "pm.visualizer.set('<b>{{a}}</b>', { a: 1 });\npm.test('after', () => pm.expect(1).to.eql(1));",
    );
    assert_passed(&output, 1);
}

#[test]
fn insomnia_scripts() {
    let output = before(
        ScriptDialect::Insomnia,
        r#"
insomnia.environment.set("a", insomnia.environment.get("host"));
insomnia.baseEnvironment.set("b", "2");
insomnia.request.addHeader({ key: "X-Custom", value: "1" });
insomnia.request.addHeader("X-Text: 2");
insomnia.request.method = "PUT";
const response = await insomnia.sendRequest("https://auth.test");
insomnia.environment.set("token", response.json().token);
console.log(require("uuid").v4().length);
"#,
    );
    assert_eq!(value(&output.environment, "a"), Some("api.example.com"));
    assert_eq!(value(&output.environment, "b"), Some("2"));
    assert_eq!(value(&output.environment, "token"), Some("new"));
    assert_eq!(sent_header(&output, "X-Custom"), Some("1"));
    assert_eq!(sent_header(&output, "X-Text"), Some("2"));
    assert_eq!(output.request.method.to_uppercase(), "PUT");

    let output = after(
        ScriptDialect::Insomnia,
        r#"
insomnia.test("status", () => { insomnia.expect(insomnia.response.code).to.eql(201); });
insomnia.test("body", () => { insomnia.expect(insomnia.response.json()).to.have.property("id", 7); });
insomnia.test("have", () => insomnia.response.to.have.status(201));
"#,
    );
    assert_passed(&output, 3);
}

#[test]
fn bruno_scripts() {
    let output = before(
        ScriptDialect::Bruno,
        r#"
bru.setEnvVar("a", bru.getEnvVar("host"));
bru.setVar("run", 1);
req.setHeader("X-Url", req.getUrl());
req.setHeaders({ "X-Many": "1" });
const body = req.getBody();
body.m = 2;
req.setBody(body);
const axios = require("axios");
const answer = await axios.post("https://auth.test/t", { a: 1 }, { headers: { "X-A": "1" } });
bru.setEnvVar("token", answer.data.token);
await bru.sleep(1);
"#,
    );
    assert_eq!(value(&output.environment, "a"), Some("api.example.com"));
    assert_eq!(value(&output.environment, "token"), Some("new"));
    assert_eq!(value(&output.runtime, "run"), Some("1"));
    assert!(sent_header(&output, "X-Url").unwrap().contains("/orders"));
    assert_eq!(sent_header(&output, "X-Many"), Some("1"));
    assert_eq!(output.request.body, r#"{"n":1,"m":2}"#);

    let output = after(
        ScriptDialect::Bruno,
        r#"
test("status", function () { expect(res.getStatus()).to.equal(201); });
test("body", function () { expect(res.getBody()).to.have.property("name"); });
test("query", () => expect(res("items[1].id")).to.equal(2));
test("header", () => expect(res.getHeader("content-type")).to.contain("json"));
test("async", async () => { await bru.sleep(1); expect(res.body.ok).to.be.true; });
bru.setNextRequest(null);
"#,
    );
    assert_passed(&output, 5);
    assert_eq!(output.next_request, Some(NextRequest::EndIteration));
}

#[test]
fn small_modules_behave_like_the_originals() {
    let output = before(
        ScriptDialect::Postman,
        r#"
const qs = require("querystring");
const assert = require("assert");
const { URL } = require("url");
assert.equal(qs.stringify({ a: 1, b: ["x", "y z"] }), "a=1&b=x&b=y%20z");
assert.deepEqual(qs.parse("a=1&b=x&b=y").b, ["x", "y"]);
assert.equal(new URL("https://a.test/p?x=1").searchParams.get("x"), "1");
assert.equal(require("atob")(require("btoa")("oi")), "oi");
try {
    await require("axios").get("https://a.test/missing");
    throw new Error("should reject");
} catch (error) {
    assert.equal(error.response.status, 404);
}
"#,
    );
    assert!(output.tests.is_empty());
}
