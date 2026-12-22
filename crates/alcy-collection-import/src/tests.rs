use alcy_domain::*;

use super::*;

#[test]
fn maps_a_nested_json_collection_with_rest_graphql_and_authentication() {
    let raw = r#"{
      "info": {"name": "Customer API", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
      "auth": {"type": "bearer", "bearer": [{"key": "token", "value": "{{token}}"}]},
      "variable": [
        {"key": "baseUrl", "value": "https://api.example.com"},
        {"key": "token", "value": "secret", "type": "secret"}
      ],
      "item": [
        {"name": "Users", "item": [
          {"name": "List users", "request": {
            "method": "GET",
            "url": {"protocol": "https", "host": ["api", "example", "com"], "path": ["users"], "query": [{"key": "limit", "value": "10"}]},
            "header": [{"key": "Accept", "value": "application/json"}]
          }},
          {"name": "Lookup", "request": {
            "method": "POST", "url": "https://api.example.com/graphql",
            "body": {"mode": "graphql", "graphql": {"query": "query Lookup { user { id } }", "variables": {"id": 1}}}
          }}
        ]}
      ]
    }"#;

    let imported = parse_collection(raw).unwrap();
    let collections = imported.collections;
    let folder = &collections[0].folders()[0];

    assert_eq!(collections[0].name(), "Customer API");
    assert_eq!(folder.name(), "Users");
    assert_eq!(folder.requests()[0].request.method, HttpMethod::Get);
    assert_eq!(folder.requests()[0].request.body_payload, BodyPayload::None);
    assert_eq!(
        folder.requests()[0].request.endpoint.url(),
        "https://api.example.com/users?limit=10"
    );
    assert_eq!(
        collections[0].authentication,
        Authentication::Bearer {
            token: "{{token}}".to_string()
        }
    );
    assert_eq!(
        folder.requests()[1].request.document.protocol,
        ProtocolId::GraphQl
    );
    assert_eq!(folder.requests()[1].request.variables, "{\n  \"id\": 1\n}");
    assert_eq!(
        folder.requests()[0].request.authentication,
        Authentication::Inherit
    );
    assert!(imported.environments.is_empty());
    assert_eq!(collections[0].variables().len(), 2);
    assert!(!collections[0].variables()[1].sensitive);
}

#[test]
fn maps_nested_urlencoded_and_formdata_bodies_preserving_structured_fields() {
    let raw = r#"{
      "info": {"name": "Bodies", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
      "item": [
        {"name": "Login", "request": {
          "method": "POST", "url": "https://api.example.com/login",
          "body": {"mode": "urlencoded", "urlencoded": [
            {"key": "user", "value": "ada"},
            {"key": "skip", "value": "x", "disabled": true}
          ]}
        }},
        {"name": "Upload", "request": {
          "method": "POST", "url": "https://api.example.com/upload",
          "body": {"mode": "formdata", "formdata": [
            {"key": "title", "value": "photo", "type": "text"},
            {"key": "file", "type": "file", "src": "/tmp/photo.png"}
          ]}
        }}
      ]
    }"#;

    let imported = parse_collection(raw).unwrap();
    let collection = &imported.collections[0];

    assert_eq!(
        collection.requests()[0].request.body_payload,
        BodyPayload::UrlEncoded(vec![
            UrlEncodedField {
                name: "user".to_string(),
                value: "ada".to_string(),
                enabled: true,
            },
            UrlEncodedField {
                name: "skip".to_string(),
                value: "x".to_string(),
                enabled: false,
            },
        ])
    );
    assert_eq!(
        collection.requests()[1].request.body_payload,
        BodyPayload::FormData(vec![
            FormDataField {
                name: "title".to_string(),
                enabled: true,
                value: FormDataFieldValue::Text("photo".to_string()),
            },
            FormDataField {
                name: "file".to_string(),
                enabled: true,
                value: FormDataFieldValue::File {
                    file_path: "/tmp/photo.png".to_string(),
                },
            },
        ])
    );
}

#[test]
fn maps_a_flat_json_export_into_multiple_collections() {
    let raw = r#"{
      "__export_format": 4,
      "__export_source": "insomnia.desktop.app:v2023.5.8",
      "resources": [
        {"_id": "wrk_a", "parentId": null, "name": "First", "scope": "collection", "_type": "workspace"},
        {"_id": "fld_a", "parentId": "wrk_a", "name": "Users", "_type": "request_group"},
        {"_id": "req_a", "parentId": "fld_a", "name": "Create", "url": "{{ _.baseUrl }}/users", "method": "POST",
         "body": {"mimeType": "application/json", "text": "{\"name\":\"Ada\"}"},
         "headers": [{"name": "Content-Type", "value": "application/json"}],
         "authentication": {"type": "basic", "username": "ada", "password": "secret"}, "_type": "request"},
        {"_id": "env_base", "parentId": "wrk_a", "name": "Base Environment", "data": {"baseUrl": "https://api.example.com", "nested": {"region": "us"}}, "isPrivate": false, "_type": "environment"},
        {"_id": "env_prod", "parentId": "env_base", "name": "Production", "data": {"baseUrl": "https://prod.example.com", "apiToken": "secret"}, "isPrivate": true, "_type": "environment"},
        {"_id": "wrk_b", "parentId": null, "name": "Second", "scope": "collection", "_type": "workspace"}
      ]
    }"#;

    let imported = parse_collection(raw).unwrap();
    let collections = imported.collections;
    let request = &collections[0].folders()[0].requests()[0].request;

    assert_eq!(collections.len(), 2);
    assert_eq!(request.endpoint.url(), "{{baseUrl}}/users");
    assert_eq!(request.document.body, "{\"name\":\"Ada\"}");
    assert_eq!(
        request.body_payload,
        BodyPayload::Raw {
            language: RawBodyLanguage::Json
        }
    );
    assert_eq!(
        request.authentication,
        Authentication::Basic {
            username: "ada".to_string(),
            password: "secret".to_string()
        }
    );
    assert_eq!(imported.environments.len(), 2);
    assert_eq!(imported.environments[1].name(), "Production");
    assert_eq!(imported.environments[1].variables().len(), 3);
    assert_eq!(
        imported.environments[1].variables()[0].value(),
        "https://prod.example.com"
    );
    assert_eq!(
        imported.environments[1].variables()[1].name(),
        "nested.region"
    );
    assert!(imported.environments[1].variables()[2].sensitive);
}

#[test]
fn maps_a_yaml_tree_export_with_query_body_and_api_key() {
    let raw = r#"
type: collection.insomnia.rest/5.0
schema_version: "5.1"
name: Billing
meta:
  id: wrk_billing
environments:
  name: Base Environment
  meta:
    id: env_base
  data:
    baseUrl: https://api.example.com
  subEnvironments:
    - name: Staging
      meta:
        id: env_staging
        isPrivate: true
      data:
        baseUrl: https://staging.example.com
        clientSecret: top-secret
collection:
  - name: Invoices
    meta:
      id: fld_invoices
    children:
      - name: Create invoice
        url: "{{ _.baseUrl }}/invoices"
        method: POST
        parameters:
          - name: dryRun
            value: "true"
        headers:
          - name: Accept
            value: application/json
        body:
          mimeType: application/x-www-form-urlencoded
          params:
            - name: customer
              value: "42"
        authentication:
          type: apikey
          key: X-API-Key
          value: "{{ _.apiKey }}"
          addTo: header
"#;

    let imported = parse_collection(raw).unwrap();
    let collections = imported.collections;
    let request = &collections[0].folders()[0].requests()[0].request;

    assert_eq!(request.endpoint.url(), "{{baseUrl}}/invoices?dryRun=true");
    assert_eq!(request.document.body, "customer=42");
    assert_eq!(
        request.authentication,
        Authentication::CustomHeader {
            name: "X-API-Key".to_string(),
            value: "{{apiKey}}".to_string()
        }
    );
    assert!(request.headers.iter().any(|header| {
        header.name() == "Content-Type" && header.value() == "application/x-www-form-urlencoded"
    }));
    assert_eq!(imported.environments.len(), 2);
    assert_eq!(imported.environments[1].name(), "Staging");
    assert!(imported.environments[1].variables()[1].sensitive);
}

#[test]
fn rejects_an_unknown_document_without_claiming_its_format() {
    assert_eq!(
        parse_collection(r#"{"version": 1, "collections": []}"#),
        Err(CollectionImportError::NotRecognized)
    );
}

#[test]
fn rejects_a_recognized_but_unsupported_version() {
    let error = parse_collection(
        r#"{"info":{"name":"X","schema":"https://schema.postman.com/json/collection/v1.0.0/collection.json"},"item":[]}"#,
    )
    .unwrap_err();

    assert!(matches!(
        error,
        CollectionImportError::UnsupportedVersion(_)
    ));
}

#[test]
fn deduplicates_names_within_each_tree_level() {
    let raw = r#"{
      "info": {"name": "X", "schema": "https://schema.getpostman.com/json/collection/v2.0.0/collection.json"},
      "item": [
        {"name": "Ping", "request": {"method": "GET", "url": "https://example.com/a"}},
        {"name": "Ping", "request": {"method": "GET", "url": "https://example.com/b"}}
      ]
    }"#;

    let collections = parse_collection(raw).unwrap().collections;
    assert_eq!(collections[0].requests()[0].name(), "Ping");
    assert_eq!(collections[0].requests()[1].name(), "Ping (2)");
}

#[test]
fn unwraps_a_collection_nested_under_a_collection_key() {
    let raw = r#"{"collection": {
      "info": {"name": "Wrapped", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
      "item": [{"name": "Ping", "request": {"method": "GET", "url": "https://example.com"}}]
    }}"#;

    let collections = parse_collection(raw).unwrap().collections;

    assert_eq!(collections[0].name(), "Wrapped");
    assert_eq!(collections[0].requests().len(), 1);
}

#[test]
fn maps_a_global_variables_export_as_an_environment() {
    let raw = r#"{
      "id": "globals",
      "values": [{"key": "tenant", "value": "acme", "enabled": true}],
      "_postman_variable_scope": "globals"
    }"#;

    let imported = parse_collection(raw).unwrap();

    assert!(imported.collections.is_empty());
    assert_eq!(imported.environments[0].name(), "Globals");
    assert_eq!(imported.environments[0].variables()[0].value(), "acme");
}

#[test]
fn rejects_the_legacy_v1_format_with_a_clear_version_error() {
    let legacy = r#"{
      "id": "c1", "name": "Old", "order": ["r1"], "folders": [],
      "requests": [{"id": "r1", "name": "Ping", "url": "https://example.com", "method": "GET"}]
    }"#;
    let dump = r#"{
      "version": 1,
      "collections": [{"id": "c1", "name": "Old", "order": [], "folders": [], "requests": []}],
      "environments": []
    }"#;

    for raw in [legacy, dump] {
        let error = parse_collection(raw).unwrap_err();
        assert!(
            matches!(&error, CollectionImportError::UnsupportedVersion(message) if message.contains("v2.1")),
            "{error:?}"
        );
    }
}

#[test]
fn maps_a_data_dump_with_collections_environments_and_globals() {
    let raw = r#"{
      "version": 1,
      "collections": [
        {"info": {"name": "Api", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
         "item": [{"name": "Ping", "request": {"method": "GET", "url": "https://example.com"}}]},
        {"info": {"name": "Api", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
         "item": []}
      ],
      "environments": [{"id": "e1", "name": "Prod", "values": [{"key": "baseUrl", "value": "https://prod.example.com"}]}],
      "globals": [{"key": "tenant", "value": "acme", "enabled": true}]
    }"#;

    let imported = parse_collection(raw).unwrap();

    let names: Vec<_> = imported.collections.iter().map(Collection::name).collect();
    assert_eq!(names, vec!["Api", "Api (2)"]);
    assert_eq!(imported.collections[0].requests().len(), 1);
    let environments: Vec<_> = imported
        .environments
        .iter()
        .map(Environment::name)
        .collect();
    assert_eq!(environments, vec!["Prod", "Globals"]);
}

#[test]
fn leaves_the_native_format_unrecognized_even_with_collections() {
    let raw = r#"{"version": 1, "collections": [{"id": "c1", "name": "X", "folders": [], "requests": []}]}"#;

    assert_eq!(
        parse_collection(raw),
        Err(CollectionImportError::NotRecognized)
    );
}

#[test]
fn maps_a_standalone_variable_export() {
    let raw = r#"{
      "id": "env_1",
      "name": "Production",
      "values": [
        {"key": "baseUrl", "value": "https://api.example.com", "enabled": true},
        {"key": "password", "value": "secret", "enabled": true, "type": "secret"},
        {"key": "disabled", "value": "ignored", "enabled": false}
      ],
      "_postman_variable_scope": "environment"
    }"#;

    let imported = parse_collection(raw).unwrap();

    assert!(imported.collections.is_empty());
    assert_eq!(imported.environments.len(), 1);
    assert_eq!(imported.environments[0].name(), "Production");
    assert_eq!(imported.environments[0].variables().len(), 2);
    assert!(imported.environments[0].variables()[1].sensitive);
}

#[test]
fn keeps_postman_descriptions_and_all_parameters_as_documentation() {
    let raw = r#"{
      "info": {"name": "Docs", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
      "item": [
        {"name": "List", "request": {
          "method": "GET",
          "description": {"content": " Lista pedidos ", "type": "text/markdown"},
          "header": [{"key": "X-Tenant", "value": "acme", "description": "Tenant"}],
          "url": {
            "raw": "https://example.com/orders/:id?page=1",
            "host": ["example", "com"],
            "query": [
              {"key": "page", "value": "1", "description": "Página"},
              {"key": "sort", "value": "asc", "disabled": true}
            ],
            "variable": [{"key": "id", "description": "Id do pedido"}]
          }
        }},
        {"name": "Plain", "request": {"method": "GET", "url": "https://example.com"}}
      ]
    }"#;

    let imported = parse_collection(raw).unwrap();
    let docs = imported.docs.unwrap();
    let requests = imported.collections[0].requests();

    assert_eq!(docs.title, "Docs");
    assert_eq!(docs.kind, ApiDocsSourceKind::Postman);
    let operation_id = &requests[0].docs_ref.as_ref().unwrap().operation_id;
    let operation = &docs.operations[operation_id];
    assert_eq!(operation.description, "Lista pedidos");
    let parameters: Vec<_> = operation
        .parameters
        .iter()
        .map(|parameter| {
            (
                parameter.name.as_str(),
                parameter.location,
                parameter.description.as_str(),
                parameter.example.as_deref(),
            )
        })
        .collect();
    use alcy_domain::ParameterLocation::*;
    assert_eq!(
        parameters,
        vec![
            ("id", Path, "Id do pedido", None),
            ("page", Query, "Página", Some("\"1\"")),
            ("sort", Query, "", Some("\"asc\"")),
            ("X-Tenant", Header, "Tenant", Some("\"acme\"")),
        ]
    );
    assert!(requests[1].docs_ref.is_none());
    assert_eq!(docs.operations.len(), 1);
}

#[test]
fn keeps_insomnia_descriptions_from_both_export_formats() {
    let flat = r#"{
      "__export_format": 4,
      "resources": [
        {"_id": "wrk_1", "_type": "workspace", "name": "Flat"},
        {"_id": "req_1", "_type": "request", "parentId": "wrk_1", "name": "Ping",
         "method": "GET", "url": "https://example.com", "description": "Verifica",
         "parameters": [{"name": "verbose", "value": "true", "description": "Detalhado"}]}
      ]
    }"#;
    let tree = r#"
type: collection.insomnia.rest/5.0
name: Tree
collection:
  - name: Ping
    method: GET
    url: https://example.com
    meta:
      description: Verifica pelo v5
"#;

    let flat = parse_collection(flat).unwrap();
    let tree = parse_collection(tree).unwrap();

    let flat_docs = flat.docs.unwrap();
    assert_eq!(flat_docs.kind, ApiDocsSourceKind::Insomnia);
    let flat_operation = flat_docs.operations.values().next().unwrap();
    assert_eq!(flat_operation.description, "Verifica");
    assert_eq!(flat_operation.parameters[0].description, "Detalhado");
    assert!(flat.collections[0].requests()[0].docs_ref.is_some());

    let tree_docs = tree.docs.unwrap();
    assert_eq!(
        tree_docs.operations.values().next().unwrap().description,
        "Verifica pelo v5"
    );
}

#[test]
fn keeps_nested_requests_without_url_instead_of_rejecting_the_collection() {
    let raw = r#"{
      "info": {"name": "Drafts", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
      "item": [
        {"name": "Ok", "request": {"method": "GET", "url": "https://example.com"}},
        {"name": "Missing", "request": {"method": "GET", "header": []}},
        {"name": "Empty", "request": {"method": "GET", "url": ""}},
        {"name": "Blank object", "request": {"method": "GET", "url": {"raw": "", "host": []}}}
      ]
    }"#;

    let requests = parse_collection(raw).unwrap().collections[0]
        .requests()
        .to_vec();

    let urls: Vec<_> = requests
        .iter()
        .map(|saved| saved.request.endpoint.url())
        .collect();
    assert_eq!(urls, vec!["https://example.com", "", "", ""]);
}

#[test]
fn joins_multi_line_header_values_into_a_single_line() {
    let raw = r#"{
      "info": {"name": "Headers", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
      "item": [{"name": "Ping", "request": {
        "method": "GET", "url": "https://example.com",
        "header": [{"key": "X-Multi", "value": "first\r\n  second\n"}],
        "auth": {"type": "apikey", "apikey": [
          {"key": "key", "value": "X-Key"}, {"key": "value", "value": "a\nb"}
        ]}
      }}]
    }"#;

    let collections = parse_collection(raw).unwrap().collections;
    let headers: Vec<_> = collections[0].requests()[0]
        .request
        .headers
        .iter()
        .map(|header| (header.name(), header.value()))
        .collect();

    assert_eq!(headers, vec![("X-Multi", "first second")]);
    assert_eq!(
        collections[0].requests()[0].request.authentication,
        Authentication::CustomHeader {
            name: "X-Key".to_string(),
            value: "a b".to_string()
        }
    );
}

#[test]
fn keeps_insomnia_requests_without_url_in_both_export_formats() {
    let flat = r#"{
      "__export_format": 4,
      "resources": [
        {"_id": "wrk_1", "_type": "workspace", "name": "Flat"},
        {"_id": "req_1", "_type": "request", "parentId": "wrk_1", "name": "Draft", "method": "GET", "url": ""}
      ]
    }"#;
    let tree = r#"
type: collection.insomnia.rest/5.0
name: Tree
collection:
  - name: Draft
    method: GET
"#;

    for raw in [flat, tree] {
        let collections = parse_collection(raw).unwrap().collections;
        assert_eq!(collections[0].requests()[0].request.endpoint.url(), "");
    }
}

#[test]
fn skips_only_the_requests_with_unsupported_methods() {
    let nested = r#"{
      "info": {"name": "Methods", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
      "item": [
        {"name": "Purge", "request": {"method": "PURGE", "url": "https://example.com"}},
        {"name": "Folder", "item": [
          {"name": "Find", "request": {"method": "PROPFIND", "url": "https://example.com"}},
          {"name": "Get", "request": {"method": "get", "url": "https://example.com"}}
        ]}
      ]
    }"#;
    let flat = r#"{
      "__export_format": 4,
      "resources": [
        {"_id": "wrk_1", "_type": "workspace", "name": "Flat"},
        {"_id": "req_1", "_type": "request", "parentId": "wrk_1", "name": "Custom", "method": "LINK", "url": "https://example.com"},
        {"_id": "req_2", "_type": "request", "parentId": "wrk_1", "name": "Get", "method": "GET", "url": "https://example.com"}
      ]
    }"#;
    let tree = r#"
type: collection.insomnia.rest/5.0
name: Tree
collection:
  - name: Custom
    method: LOCK
    url: https://example.com
  - name: Get
    method: GET
    url: https://example.com
"#;

    let nested = parse_collection(nested).unwrap().collections;
    assert!(nested[0].requests().is_empty());
    assert_eq!(nested[0].folders()[0].requests().len(), 1);
    assert_eq!(nested[0].folders()[0].requests()[0].name(), "Get");
    for raw in [flat, tree] {
        let collections = parse_collection(raw).unwrap().collections;
        let names: Vec<_> = collections[0].requests().iter().map(|r| r.name()).collect();
        assert_eq!(names, vec!["Get"]);
    }
}

#[test]
fn collections_without_descriptions_produce_no_documentation() {
    let raw = r#"{
      "info": {"name": "X", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
      "item": [{"name": "Ping", "request": {"method": "GET", "url": {"raw": "https://example.com", "query": [{"key": "a", "value": "1"}]}}}]
    }"#;

    let imported = parse_collection(raw).unwrap();

    assert!(imported.docs.is_none());
    assert!(imported.collections[0].requests()[0].docs_ref.is_none());
}

#[test]
fn scripts_stay_where_they_were_written() {
    let raw = r#"{
      "info":{"name":"Scripts","schema":"https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
      "event":[{"listen":"prerequest","script":{"exec":["pm.environment.set('root', '1')"]}}],
      "item":[{"name":"Folder","event":[{"listen":"test","script":{"exec":"pm.test('ok', () => pm.expect(1).to.equal(1))"}}],
        "item":[{"name":"Request","event":[{"listen":"prerequest","script":{"exec":"pm.sendRequest('x')"}}],"request":{"method":"GET","url":"https://example.test"}}]}]
    }"#;
    let imported = parse_collection(raw).unwrap();
    let collection = &imported.collections[0];
    let folder = &collection.folders()[0];
    let request = &folder.requests()[0].request;

    assert_eq!(
        collection.scripts.pre_request,
        "al.environment.set('root', '1')"
    );
    assert_eq!(
        folder.scripts.post_response,
        "al.test('ok', () => al.expect(1).to.equal(1))"
    );
    assert_eq!(
        request.pre_request_script,
        "const pm = al.compat('postman');\n\npm.sendRequest('x')"
    );
    let summary: Vec<_> = imported
        .scripts
        .iter()
        .map(|script| {
            (
                script.owner,
                &*script.path,
                script.status(),
                script.uses_network(),
            )
        })
        .collect();
    assert_eq!(
        summary,
        [
            (
                ScriptOwner::Collection,
                "Scripts",
                ScriptStatus::Converted,
                false
            ),
            (
                ScriptOwner::Folder,
                "Scripts / Folder",
                ScriptStatus::Converted,
                false
            ),
            (
                ScriptOwner::Request,
                "Scripts / Folder / Request",
                ScriptStatus::Compatible,
                true
            ),
        ]
    );
    assert!(imported.warnings.is_empty());
}

#[test]
fn converts_postman_legacy_environment_helpers_and_local_variable_scopes() {
    let raw = r#"{
      "info":{"name":"Scoped","schema":"https://schema.getpostman.com/json/collection/v2.1.0/collection.json"},
      "variable":[{"key":"baseUrl","value":"https://collection.test"}],
      "item":[{"name":"Users","variable":[{"key":"tenant","value":"folder"}],
        "item":[{"name":"Get","event":[{"listen":"prerequest","script":{"exec":"postman.setEnvironmentVariable('token', 'abc')"}}],
          "request":{"method":"GET","url":"{{baseUrl}}/users"}}]}]
    }"#;

    let imported = parse_collection(raw).unwrap();
    let collection = &imported.collections[0];
    let folder = &collection.folders()[0];
    let request = &folder.requests()[0].request;

    assert_eq!(collection.variables()[0].name(), "baseUrl");
    assert_eq!(collection.variables()[0].value(), "https://collection.test");
    assert_eq!(folder.variables()[0].name(), "tenant");
    assert_eq!(folder.variables()[0].value(), "folder");
    assert!(request.pre_request_script.contains("al.environment.set"));
    assert!(
        !request
            .pre_request_script
            .contains("postman.setEnvironmentVariable")
    );
}

#[test]
fn imports_open_collection_tree_scripts_variables_and_environments() {
    let files = vec![
        BrunoFile {
            relative_path: "opencollection.yml".into(),
            content: r#"opencollection: "1.0.0"
info:
  name: Demo
request:
  variables:
    - name: baseUrl
      value: https://collection.test
  scripts:
    - type: before-request
      code: bru.setCollectionVar('root', '1')
"#
            .into(),
        },
        BrunoFile {
            relative_path: "users/folder.yml".into(),
            content: r#"info:
  name: Users
  type: folder
request:
  variables:
    - name: baseUrl
      value: https://folder.test
    - name: retry
      value:
        type: number
        data: "2"
  scripts:
    - type: after-response
      code: bru.setFolderVar('seen', true)
"#
            .into(),
        },
        BrunoFile {
            relative_path: "users/get-user.yml".into(),
            content: r#"info:
  name: Get user
  type: http
http:
  method: GET
  url: "{{baseUrl}}/users/1"
runtime:
  scripts:
    - type: before-request
      code: bru.setEnvVar('token', 'abc')
"#
            .into(),
        },
        BrunoFile {
            relative_path: "environments/development.yml".into(),
            content: r#"name: Development
variables:
  - name: baseUrl
    value: https://environment.test
  - name: apiToken
    value: secret
    secret: true
"#
            .into(),
        },
    ];

    let imported = parse_bruno_directory("fallback", &files).unwrap();
    let collection = &imported.collections[0];
    let folder = &collection.folders()[0];
    let request = &folder.requests()[0].request;

    assert_eq!(folder.name(), "Users");
    assert_eq!(folder.requests()[0].name(), "Get user");
    assert_eq!(collection.variables()[0].value(), "https://collection.test");
    assert_eq!(folder.variables()[0].value(), "https://folder.test");
    assert_eq!(folder.variables()[1].value(), "2");
    assert_eq!(
        collection.scripts.pre_request,
        "al.collection.set('root', '1')"
    );
    assert_eq!(
        request.pre_request_script,
        "al.environment.set('token', 'abc')"
    );
    assert!(
        folder
            .scripts
            .post_response
            .contains("bru.setFolderVar('seen', true)")
    );
    assert_eq!(imported.scripts.len(), 3);
    assert_eq!(imported.environments[0].name(), "Development");
    assert_eq!(imported.environments[0].variables().len(), 2);
    assert!(imported.environments[0].variables()[1].sensitive);
}

#[test]
fn imports_open_collection_websocket_items() {
    let files = vec![
        BrunoFile {
            relative_path: "opencollection.yml".into(),
            content: "opencollection: \"1.0.0\"\ninfo:\n  name: Demo\n".into(),
        },
        BrunoFile {
            relative_path: "live.yml".into(),
            content: "info:\n  name: Live\n  type: websocket\nwebsocket:\n  url: wss://live.test\n  message:\n    type: json\n    data: '{}'\n"
                .into(),
        },
    ];

    let imported = parse_bruno_directory("fallback", &files).unwrap();

    let live = &imported.collections[0].requests()[0];
    assert_eq!(live.request.document.protocol, ProtocolId::WebSocket);
    assert_eq!(live.request.document.body, "{}");
    assert!(imported.warnings.is_empty());
}

#[test]
fn bruno_responses_go_from_the_request_to_the_collection() {
    let files = |config: &str| {
        vec![
            BrunoFile { relative_path: "bruno.json".into(), content: config.into() },
            BrunoFile { relative_path: "collection.bru".into(), content: "script:post-response {\n  console.log('collection')\n}".into() },
            BrunoFile { relative_path: "users/get.bru".into(), content: "meta {\n name: Get user\n}\nget {\n url: https://example.test/users\n}\nscript:post-response {\nconsole.log('request')\n}\ntests {\ntest('ok', () => expect(1).equal(1))\n}".into() },
        ]
    };

    let imported = parse_bruno_directory("fallback", &files(r#"{"name":"Demo"}"#)).unwrap();

    let collection = &imported.collections[0];
    assert_eq!(collection.post_script_order, PostScriptOrder::InnerFirst);
    assert_eq!(
        collection.scripts.post_response,
        "console.log('collection')"
    );
    assert_eq!(
        collection.folders()[0].requests()[0]
            .request
            .post_response_script,
        "console.log('request')\n\nal.test('ok', () => al.expect(1).equal(1))"
    );
    let sequential = parse_bruno_directory(
        "x",
        &files(r#"{"name":"D","scripts":{"flow":"sequential"}}"#),
    )
    .unwrap();
    assert_eq!(
        sequential.collections[0].post_script_order,
        PostScriptOrder::OuterFirst
    );
}
