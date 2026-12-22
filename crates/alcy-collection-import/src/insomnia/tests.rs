use alcy_domain::*;

use crate::session::{ImportWarningCode, ScriptOwner};
use crate::{ImportedCollectionData, parse_collection};

const FLAT: &str = r#"{"__export_format":4,"resources":[
  {"_type":"workspace","_id":"w","name":"API"},
  {"_type":"request_group","_id":"f","parentId":"w","name":"Users","metaSortKey":1,
   "authentication":{"type":"bearer","token":"{{ _.token }}","prefix":"JWT"},
   "headers":[{"name":"X-Team","value":"a"},{"name":"Accept","value":"text/plain"}],
   "environment":{"tenant":"acme"},
   "preRequestScript":"insomnia.environment.set('a', 1);"},
  {"_type":"request","_id":"r2","parentId":"f","name":"Second","metaSortKey":2,"method":"GET","url":"https://a.test/:id",
   "pathParameters":[{"name":"id","value":"7"}],"headers":[{"name":"accept","value":"application/json"}],"authentication":{},
   "afterResponseScript":"insomnia.test('ok', () => insomnia.expect(insomnia.response.code).to.eql(200));"},
  {"_type":"request","_id":"r1","parentId":"f","name":"First","metaSortKey":1,"method":"POST","url":"https://a.test/{% response 'body', 'req_1' %}",
   "authentication":{"type":"none"},
   "body":{"mimeType":"multipart/form-data","params":[{"name":"t","value":"1"},{"name":"f","type":"file","fileName":"/a.png"},{"name":"g","type":"file"}]}},
  {"_type":"grpc_request","_id":"g","parentId":"w","name":"Hello","url":"grpc://localhost:50051","protoFileId":"p","protoMethodName":"/pkg.Greeter/SayHello","body":{"text":"{}"},"metadata":[{"name":"k","value":"v"}]},
  {"_type":"websocket_request","_id":"ws","parentId":"w","name":"Chat","url":"wss://a.test/{{ _.room }}","authentication":{"type":"bearer","token":"abc"}},
  {"_type":"websocket_payload","_id":"p1","parentId":"ws","value":"{\"join\":1}","mode":"application/json"},
  {"_type":"socketio_request","_id":"s","parentId":"w","name":"Live","url":"https://a.test"},
  {"_type":"cookie_jar","_id":"c","parentId":"w","name":"Jar"}
]}"#;

const TREE: &str = r#"
type: collection.insomnia.rest/5.0
name: API
collection:
  - name: Users
    meta: { id: fld_1 }
    environment: { tenant: acme }
    authentication: { type: bearer, token: "{{ _.token }}", prefix: JWT }
    headers:
      - { name: X-Team, value: a }
      - { name: Accept, value: text/plain }
    scripts:
      preRequest: insomnia.environment.set('a', 1);
    children:
      - name: Second
        meta: { id: req_2 }
        method: GET
        url: https://a.test/:id
        pathParameters: [{ name: id, value: "7" }]
        headers: [{ name: accept, value: application/json }]
        authentication: {}
        scripts:
          afterResponse: "insomnia.test('ok', () => insomnia.expect(insomnia.response.code).to.eql(200));"
  - name: Hello
    meta: { id: greq_1 }
    url: grpc://localhost:50051
    protoFileId: p
    protoMethodName: /pkg.Greeter/SayHello
    body: { text: "{}" }
    metadata: [{ name: k, value: v }]
  - name: Chat
    meta: { id: ws-req_1 }
    url: wss://a.test/{{ _.room }}
  - name: Live
    meta: { id: socketio-req_1 }
    url: https://a.test
"#;

fn both() -> [ImportedCollectionData; 2] {
    [FLAT, TREE].map(|raw| parse_collection(raw).unwrap())
}

#[test]
fn folders_pass_on_scripts_authentication_headers_and_variables() {
    for imported in both() {
        let folder = &imported.collections[0].folders()[0];
        assert_eq!(folder.scripts.pre_request, "al.environment.set('a', 1);");
        assert_eq!(
            folder.authentication,
            Authentication::CustomHeader {
                name: "Authorization".into(),
                value: "JWT {{token}}".into()
            }
        );
        assert_eq!(folder.variables()[0].name(), "tenant");

        let request = &folder
            .requests()
            .iter()
            .find(|saved| saved.name() == "Second")
            .unwrap()
            .request;
        assert_eq!(request.authentication, Authentication::Inherit);
        assert_eq!(request.route_parameters[0].value, "7");
        let headers: Vec<_> = request
            .headers
            .iter()
            .map(|header| (header.name(), header.value()))
            .collect();
        assert_eq!(headers, [("X-Team", "a"), ("accept", "application/json")]);
        assert_eq!(
            request.post_response_script,
            "al.test('ok', () => al.expect(al.response.status).to.eql(200));"
        );
        let owners: Vec<_> = imported
            .scripts
            .iter()
            .map(|script| (script.owner, &*script.path))
            .collect();
        assert_eq!(
            owners,
            [
                (ScriptOwner::Folder, "API / Users"),
                (ScriptOwner::Request, "API / Users / Second")
            ]
        );
    }
}

#[test]
fn other_protocols_are_imported_or_reported() {
    for imported in both() {
        let requests = imported.collections[0].requests();
        let grpc = &requests[0].request;
        assert_eq!(grpc.document.protocol, ProtocolId::Grpc);
        assert_eq!(grpc.grpc.path().unwrap(), "/pkg.Greeter/SayHello");
        assert_eq!(grpc.headers[0].name(), "k");
        assert_eq!(grpc.document.body, "{}");
        let chat = &requests[1].request;
        assert_eq!(chat.document.protocol, ProtocolId::WebSocket);
        assert_eq!(chat.endpoint.url(), "wss://a.test/{{room}}");
        assert_eq!(requests.len(), 2);
        let codes: Vec<_> = imported
            .warnings
            .iter()
            .filter(|warning| !warning.path.contains("First"))
            .map(|warning| (warning.code, &*warning.path, &*warning.detail))
            .collect();
        assert_eq!(
            codes,
            [
                (ImportWarningCode::MissingProto, "API / Hello", ""),
                (
                    ImportWarningCode::SkippedProtocol,
                    "API / Live",
                    "Socket.IO"
                ),
            ]
        );
    }
}

#[test]
fn forms_keep_their_files_and_requests_their_order() {
    let imported = parse_collection(FLAT).unwrap();

    let requests = imported.collections[0].folders()[0].requests();
    assert_eq!(requests[0].name(), "First");
    let request = &requests[0].request;
    assert_eq!(request.authentication, Authentication::None);
    let BodyPayload::FormData(fields) = &request.body_payload else {
        panic!("{:?}", request.body_payload);
    };
    assert_eq!(fields[0].value, FormDataFieldValue::Text("1".into()));
    assert_eq!(
        fields[1].value,
        FormDataFieldValue::File {
            file_path: "/a.png".into()
        }
    );
    // The type comes from the body, which also sets the boundary.
    assert!(
        request
            .headers
            .iter()
            .all(|header| header.name() != "Content-Type")
    );
    let codes: Vec<_> = imported
        .warnings
        .iter()
        .filter(|warning| warning.path.ends_with("First"))
        .map(|warning| (warning.code, &*warning.detail))
        .collect();
    assert_eq!(
        codes,
        [
            (ImportWarningCode::SkippedFile, "g"),
            (ImportWarningCode::TemplateTag, "response")
        ]
    );
    let chat = &imported.collections[0].requests()[1].request;
    assert_eq!(chat.document.body, "{\"join\":1}");
    assert_eq!(chat.websocket.message_format, WebSocketMessageFormat::Json);
}

#[test]
fn environment_and_design_files_are_accepted() {
    let environments = parse_collection(
        "type: environment.insomnia.rest/5.0\nname: Shared\nenvironments:\n  name: Base\n  data: { a: 1 }\n",
    )
    .unwrap();
    assert!(environments.collections.is_empty());
    assert_eq!(environments.environments[0].name(), "Base");

    let design = parse_collection(
        "type: spec.insomnia.rest/5.0\nname: Doc\ncollection:\n  - { name: Ping, method: GET, url: 'https://a.test' }\n",
    )
    .unwrap();
    assert_eq!(design.collections[0].requests().len(), 1);
}
