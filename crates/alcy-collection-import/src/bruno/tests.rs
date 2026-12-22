use alcy_domain::*;

use super::{BrunoFile, parse_bruno_directory};
use crate::session::ImportWarningCode;
use crate::{ImportedCollectionData, parse_collection};

fn import(files: &[(&str, &str)]) -> ImportedCollectionData {
    let files: Vec<BrunoFile> = files
        .iter()
        .map(|(path, content)| BrunoFile {
            relative_path: path.to_string(),
            content: content.to_string(),
        })
        .collect();
    parse_bruno_directory("API", &files).unwrap()
}

const REQUEST: &str = "meta {
  name: Create user
  type: http
  seq: 2
}

post {
  url: https://a.test/users/:id?page=1
  body: json
  auth: inherit
}

params:query {
  page: 1
  ~off: 2
}

params:path {
  id: {{userId}}
}

headers {
  X-Trace: it's on
  ~X-Off: 1
}

body:json {
  {
    \"name\": \"Ada\"
  }
}

body:text {
  unused
}

vars:pre-request {
  local: 1
}

vars:post-response {
  token: res.body.token
}

assert {
  res.status: eq 201
  ~res.body: isString
}

script:post-response {
  const code = res.getStatus();
}

tests {
  test(\"named\", function () {
    expect(res.getStatus()).to.equal(201);
  });
}

docs {
  Creates a user.
}
";

#[test]
fn every_part_of_a_request_file_is_read() {
    let imported = import(&[("create.bru", REQUEST)]);

    let saved = &imported.collections[0].requests()[0];
    let request = &saved.request;
    assert_eq!(saved.name(), "Create user");
    assert_eq!(request.method, HttpMethod::Post);
    // The address has the query already; the list does not repeat it.
    assert_eq!(request.endpoint.url(), "https://a.test/users/:id?page=1");
    assert_eq!(request.route_parameters[0].value, "{{userId}}");
    assert_eq!(request.authentication, Authentication::Inherit);
    assert_eq!(request.document.body, "{\n  \"name\": \"Ada\"\n}");
    let headers: Vec<_> = request
        .headers
        .iter()
        .map(|header| (header.name(), header.value(), header.enabled))
        .collect();
    assert_eq!(
        headers,
        [
            ("X-Trace", "it's on", true),
            ("X-Off", "1", false),
            ("Content-Type", "application/json", true)
        ]
    );
    assert_eq!(
        request.pre_request_script,
        "al.variables.set('local', '1');"
    );
    assert_eq!(
        request.post_response_script,
        "al.runtime.set('token', al.response.data.token);

const code = al.response.status;

al.test('res.status: eq 201', () => {
  al.expect(al.response.status).to.equal(201);
});

al.test(\"named\", function () {
  al.expect(al.response.status).to.equal(201);
});"
    );
    assert!(
        imported.scripts[1]
            .original
            .contains("assert {\n  res.status: eq 201\n}")
    );
    let docs = imported.docs.unwrap();
    assert_eq!(
        docs.operations.values().next().unwrap().description,
        "Creates a user."
    );
    assert!(imported.warnings.is_empty());
}

#[test]
fn collection_and_folders_pass_on_what_they_have() {
    let imported = import(&[
        ("bruno.json", r#"{"name":"Shop"}"#),
        (
            "collection.bru",
            "headers {\n  X-Team: a\n}\nauth {\n  mode: apikey\n}\nauth:apikey {\n  key: X-Key\n  value: {{apiKey}}\n  placement: header\n}\nvars:pre-request {\n  baseUrl: https://a.test\n  ~old: 1\n}\nscript:pre-request {\n  bru.setVar('a', 1);\n}\n",
        ),
        (
            "z/folder.bru",
            "meta {\n  name: Users\n  seq: 1\n}\nauth {\n  mode: none\n}\n",
        ),
        (
            "z/b.bru",
            "meta {\n  name: B\n  seq: 1\n}\nget {\n  url: {{baseUrl}}\n  auth: inherit\n}\n",
        ),
        (
            "z/a.bru",
            "meta {\n  name: A\n  seq: 2\n}\nget {\n  url: {{baseUrl}}\n  auth: none\n}\nheaders {\n  x-team: b\n}\n",
        ),
        ("a/x.bru", "get {\n  url: https://a.test\n}\n"),
        (
            "environments/dev.bru",
            "vars {\n  host: a\n  ~off: b\n}\nvars:secret [\n  apiKey\n]\n",
        ),
        ("helpers.js", "module.exports = {};"),
    ]);

    let collection = &imported.collections[0];
    assert_eq!(collection.name(), "Shop");
    assert_eq!(
        collection.authentication,
        Authentication::CustomHeader {
            name: "X-Key".into(),
            value: "{{apiKey}}".into()
        }
    );
    assert_eq!(collection.variables().len(), 1);
    assert_eq!(collection.scripts.pre_request, "al.runtime.set('a', 1);");
    let names: Vec<_> = collection.folders().iter().map(Folder::name).collect();
    assert_eq!(names, ["Users", "a"]);
    let users = &collection.folders()[0];
    assert_eq!(users.authentication, Authentication::Inherit);
    assert_eq!(users.requests()[0].name(), "B");
    assert_eq!(users.requests()[0].request.headers[0].value(), "a");
    assert_eq!(users.requests()[1].request.headers.len(), 1);
    assert_eq!(users.requests()[1].request.headers[0].value(), "b");
    assert_eq!(
        users.requests()[1].request.authentication,
        Authentication::None
    );
    assert_eq!(collection.folders()[1].requests()[0].name(), "x");

    let environment = &imported.environments[0];
    assert_eq!(environment.name(), "dev");
    assert_eq!(environment.variables().len(), 2);
    assert!(environment.variables()[1].sensitive);
}

#[test]
fn bodies_follow_the_mode_of_the_request() {
    let body = |mode: &str, blocks: &str| {
        let source = format!("post {{\n  url: https://a.test\n  body: {mode}\n}}\n{blocks}\n");
        import(&[("a.bru", &source)]).collections[0].requests()[0]
            .request
            .body_payload
            .clone()
    };

    let BodyPayload::UrlEncoded(fields) = body(
        "formUrlEncoded",
        "body:form-urlencoded {\n  a: 1\n  ~b: 2\n}",
    ) else {
        panic!()
    };
    assert_eq!((fields[0].enabled, fields[1].enabled), (true, false));
    let BodyPayload::FormData(fields) = body(
        "multipartForm",
        "body:multipart-form {\n  t: x @contentType(text/plain)\n  f: @file(a.png|b.png) @contentType(image/png)\n}",
    ) else {
        panic!()
    };
    assert_eq!(fields[0].value, FormDataFieldValue::Text("x".into()));
    assert_eq!(fields.len(), 3);
    assert_eq!(
        body(
            "file",
            "body:file {\n  ~file: @file(no.bin)\n  file: @file(yes.bin)\n}"
        ),
        BodyPayload::Binary {
            file_path: "yes.bin".into()
        }
    );
    assert_eq!(
        body("xml", "body:xml {\n  <a/>\n}"),
        BodyPayload::Raw {
            language: RawBodyLanguage::Xml
        }
    );
    assert_eq!(body("none", "body:json {\n  {}\n}"), BodyPayload::None);
}

#[test]
fn other_protocols_and_methods_are_imported_or_reported() {
    let imported = import(&[
        (
            "a.bru",
            "meta {\n  type: grpc\n}\ngrpc {\n  url: grpc://a.test:1\n  method: /pkg.Svc/Do\n  protoPath: a.proto\n}\nmetadata {\n  k: v\n}\nbody:grpc {\n  name: m\n  content: '''\n    {\"a\": 1}\n  '''\n}\n",
        ),
        (
            "b.bru",
            "ws {\n  url: wss://a.test\n}\nbody:ws {\n  type: json\n  content: '''\n    {}\n  '''\n}\n",
        ),
        (
            "c.bru",
            "http {\n  method: PURGE\n  url: https://a.test\n}\n",
        ),
        (
            "d.bru",
            "get {\n  url: https://a.test\n  auth: awsv4\n}\nexample {\n  name: x\n}\n",
        ),
    ]);

    let requests = imported.collections[0].requests();
    assert_eq!(requests[0].request.grpc.method, "Do");
    assert_eq!(requests[0].request.document.body, "{\"a\": 1}");
    assert_eq!(requests[0].request.headers[0].name(), "k");
    assert_eq!(requests[1].request.document.protocol, ProtocolId::WebSocket);
    let codes: Vec<_> = imported
        .warnings
        .iter()
        .map(|warning| (warning.code, &*warning.path, &*warning.detail))
        .collect();
    assert_eq!(
        codes,
        [
            (ImportWarningCode::MissingProto, "API / a", ""),
            (ImportWarningCode::UnsupportedMethod, "API / c", "PURGE"),
            (
                ImportWarningCode::UnsupportedAuthentication,
                "API / d",
                "awsv4"
            ),
            (ImportWarningCode::SkippedExamples, "API / d", "example"),
        ]
    );
}

#[test]
fn an_open_collection_document_is_read_in_full() {
    let imported = parse_collection(
        r#"
opencollection: "1.0.0"
info: { name: Shop }
config:
  environments:
    - name: base
      variables: [{ name: host, value: a }]
    - name: dev
      extends: base
      variables: [{ name: key, secret: true }]
request:
  auth: { type: basic, username: u, password: p }
  headers: [{ name: X-Team, value: a }]
items:
  - info: { name: Form, type: http, seq: 2 }
    http:
      method: POST
      url: https://a.test/:id
      params:
        - { name: id, value: "1", type: path }
        - { name: q, value: "2", type: query }
        - { name: off, value: "3", type: query, disabled: true }
      body:
        - { title: one, body: { type: json, data: "{}" } }
        - { title: two, selected: true, body: { type: form-urlencoded, data: [{ name: a, value: b }] } }
      auth: inherit
    runtime:
      assertions: [{ expression: res.status, operator: eq, value: "200" }]
      actions:
        - type: set-variable
          selector: { expression: res.body.id, method: jsonq }
          variable: { name: id, scope: runtime }
    examples:
      - name: ok
        request: { url: "https://a.test/1", method: POST }
        response: { status: 201, body: { type: json, data: "{}" } }
  - info: { name: Query, type: graphql, seq: 1 }
    graphql:
      url: https://a.test/graphql
      body: { query: "{ a }", variables: "{\"x\":1}" }
      auth: { type: oauth2, flow: client_credentials, accessTokenUrl: https://t, credentials: { clientId: i, clientSecret: s } }
  - type: script
    script: module.exports = {}
"#,
    )
    .unwrap();

    let collection = &imported.collections[0];
    assert!(matches!(
        collection.authentication,
        Authentication::Basic { .. }
    ));
    let requests = collection.requests();
    assert_eq!(requests.len(), 2);
    let query = &requests[0].request;
    assert_eq!(query.document.protocol, ProtocolId::GraphQl);
    assert_eq!(query.variables, "{\"x\":1}");
    assert_eq!(
        query.authentication,
        Authentication::OAuth2ClientCredentials {
            client_id: "i".into(),
            client_secret: "s".into(),
            token_url: "https://t".into(),
            scope: String::new()
        }
    );
    let form = &requests[1].request;
    assert_eq!(form.authentication, Authentication::Inherit);
    assert_eq!(form.endpoint.url(), "https://a.test/:id?q=2");
    assert_eq!(form.route_parameters[0].name, "id");
    assert_eq!(form.headers[0].name(), "X-Team");
    assert!(matches!(form.body_payload, BodyPayload::UrlEncoded(_)));
    assert!(
        form.post_response_script.starts_with(
            "al.runtime.set('id', al.response.data.id);\n\nal.test('res.status: eq 200'"
        )
    );
    assert_eq!(requests[1].examples()[0].response.status_code, 201);
    assert_eq!(imported.environments[1].variables().len(), 2);
    assert!(imported.environments[1].variables()[1].sensitive);
    assert!(imported.warnings.is_empty(), "{:?}", imported.warnings);
}
