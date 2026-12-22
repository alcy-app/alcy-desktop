use alcy_domain::*;

use crate::session::ImportWarningCode;
use crate::{ImportedCollectionData, parse_collection};

fn import(rest: &str) -> ImportedCollectionData {
    parse_collection(&format!(
        r#"{{"info":{{"name":"API","schema":"https://schema.getpostman.com/json/collection/v2.1.0/collection.json"}},{rest}}}"#
    ))
    .unwrap()
}

fn warnings(imported: &ImportedCollectionData) -> Vec<(ImportWarningCode, &str, &str)> {
    imported
        .warnings
        .iter()
        .map(|warning| (warning.code, &*warning.path, &*warning.detail))
        .collect()
}

#[test]
fn path_variables_keep_their_values() {
    let imported = import(
        r#""item":[{"name":"Get","request":{"method":"GET","url":{"raw":"https://a.test/users/:id","variable":[{"key":"id","value":"{{ userId }}"},{"key":"empty"}]}}}]"#,
    );

    assert_eq!(
        imported.collections[0].requests()[0]
            .request
            .route_parameters,
        [
            RouteParameter {
                name: "id".into(),
                value: "{{userId}}".into()
            },
            RouteParameter {
                name: "empty".into(),
                value: String::new()
            }
        ]
    );
}

#[test]
fn an_address_alone_is_a_get_request() {
    let imported =
        import(r#""item":[{"name":"Ping","request":"https://a.test/ping"},{"name":"Bad"}]"#);

    let request = &imported.collections[0].requests()[0].request;
    assert_eq!(request.method, HttpMethod::Get);
    assert_eq!(request.endpoint.url(), "https://a.test/ping");
    assert_eq!(
        warnings(&imported),
        [(ImportWarningCode::InvalidEntry, "API / Bad", "")]
    );
}

#[test]
fn files_of_a_body_are_all_kept() {
    let imported = import(
        r#""item":[
          {"name":"Many","request":{"method":"POST","url":"https://a.test","body":{"mode":"formdata","formdata":[{"key":"f","type":"file","src":["/a.png","/b.png"]}]}}},
          {"name":"File","request":{"method":"PUT","url":"https://a.test","body":{"mode":"file","file":{"src":"/c.bin"}}}},
          {"name":"Lost","request":{"method":"PUT","url":"https://a.test","body":{"mode":"file","file":{}}}}
        ]"#,
    );

    let requests = imported.collections[0].requests();
    let file = |path: &str| FormDataField {
        name: "f".into(),
        enabled: true,
        value: FormDataFieldValue::File {
            file_path: path.into(),
        },
    };
    assert_eq!(
        requests[0].request.body_payload,
        BodyPayload::FormData(vec![file("/a.png"), file("/b.png")])
    );
    assert_eq!(
        requests[1].request.body_payload,
        BodyPayload::Binary {
            file_path: "/c.bin".into()
        }
    );
    assert_eq!(
        warnings(&imported),
        [(ImportWarningCode::SkippedFile, "API / Lost", "body")]
    );
}

#[test]
fn authentication_is_inherited_like_in_the_source() {
    let imported = import(
        r#""auth":{"type":"apikey","apikey":[{"key":"key","value":"k"},{"key":"value","value":"v"},{"key":"in","value":"query"}]},
        "item":[
          {"name":"Inherits","request":{"method":"GET","url":"https://a.test?x=1"}},
          {"name":"None","request":{"method":"GET","url":"https://a.test","auth":{"type":"noauth"}}},
          {"name":"Folder","auth":{"type":"basic","basic":{"username":"u","password":"p"}},"item":[
            {"name":"Aws","request":{"method":"GET","url":"https://a.test","auth":{"type":"awsv4"}}},
            {"name":"Token","request":{"method":"GET","url":"https://a.test","auth":{"type":"oauth2","oauth2":[{"key":"accessToken","value":"t"}]}}},
            {"name":"Inner","request":{"method":"GET","url":"https://a.test"}}
          ]}
        ]"#,
    );

    let collection = &imported.collections[0];
    // A key in the query has no equal to inherit, so it goes to the address.
    assert_eq!(collection.authentication, Authentication::None);
    let requests = collection.requests();
    assert_eq!(requests[0].request.endpoint.url(), "https://a.test?x=1&k=v");
    assert_eq!(requests[1].request.endpoint.url(), "https://a.test");
    let folder = &collection.folders()[0];
    assert_eq!(
        folder.authentication,
        Authentication::Basic {
            username: "u".into(),
            password: "p".into()
        }
    );
    let auth = |index: usize| &folder.requests()[index].request.authentication;
    assert_eq!(auth(0), &Authentication::None);
    assert_eq!(auth(1), &Authentication::Bearer { token: "t".into() });
    assert_eq!(auth(2), &Authentication::Inherit);
    assert_eq!(
        folder.requests()[2].request.endpoint.url(),
        "https://a.test"
    );
    assert_eq!(
        warnings(&imported),
        [
            (
                ImportWarningCode::UnsupportedAuthentication,
                "API / Folder / Aws",
                "awsv4"
            ),
            (
                ImportWarningCode::SavedTokenOnly,
                "API / Folder / Token",
                "oauth2"
            ),
        ]
    );
}

#[test]
fn saved_responses_become_examples() {
    let imported = import(
        r#""item":[{"name":"Get","request":{"method":"GET","url":"https://a.test"},"response":[
          {"name":"Created","originalRequest":{"method":"POST","url":"https://a.test/new"},"code":201,"_postman_previewlanguage":"json","header":[{"key":"X","value":"1"}],"body":"{}"},
          {"name":"Plain","code":404,"header":null,"body":null}
        ]}]"#,
    );

    let examples = imported.collections[0].requests()[0].examples();
    assert_eq!(examples.len(), 2);
    assert_eq!(examples[0].request.name(), "Created");
    assert_eq!(examples[0].request.request.method, HttpMethod::Post);
    assert_eq!(examples[0].response.status_code, 201);
    assert_eq!(examples[0].response.language, RawBodyLanguage::Json);
    assert_eq!(examples[0].response.headers[0].name, "X");
    assert_eq!(examples[1].request.request.endpoint.url(), "https://a.test");
    assert_eq!(examples[1].response.status_code, 404);
}

#[test]
fn what_stays_out_is_said() {
    let imported = import(
        r#""item":[
          {"name":"Purge","request":{"method":"PURGE","url":"https://a.test"}},
          {"name":"Dynamic","request":{"method":"GET","url":"https://a.test/{{$guid}}/{{$randomEmail}}?a={{$randomEmail}}"}}
        ]"#,
    );

    assert_eq!(
        warnings(&imported),
        [
            (ImportWarningCode::UnsupportedMethod, "API / Purge", "PURGE"),
            (
                ImportWarningCode::UnknownDynamicVariable,
                "API / Dynamic",
                "$randomEmail"
            ),
        ]
    );
}
