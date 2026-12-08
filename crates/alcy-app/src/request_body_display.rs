//! Readable text of the body a request sends, for run reports: templates
//! resolved, sensitive values masked, files named instead of read.

use alcy_domain::{BodyPayload, EnvironmentVariable, FormDataFieldValue, ProtocolId, Request};

use crate::resolve_variables::resolve_body_for_display;

/// Body `request` sends once `variables` are applied, or `None` when it sends
/// none. Form fields go one per line; files show as `@path`.
pub fn request_body_for_display(
    request: &Request,
    variables: &[EnvironmentVariable],
) -> Option<String> {
    let resolve = |template: &str| resolve_body_for_display(template, variables);
    let text = match request.document.protocol {
        ProtocolId::Rest => match &request.body_payload {
            BodyPayload::None | BodyPayload::Raw { .. } => resolve(&request.document.body),
            BodyPayload::UrlEncoded(fields) => fields
                .iter()
                .filter(|field| field.enabled)
                .map(|field| format!("{}={}", resolve(&field.name), resolve(&field.value)))
                .collect::<Vec<_>>()
                .join("\n"),
            BodyPayload::FormData(fields) => fields
                .iter()
                .filter(|field| field.enabled)
                .map(|field| match &field.value {
                    FormDataFieldValue::Text(value) => {
                        format!("{}={}", resolve(&field.name), resolve(value))
                    }
                    FormDataFieldValue::File { file_path } => {
                        format!("{}=@{}", resolve(&field.name), resolve(file_path))
                    }
                })
                .collect::<Vec<_>>()
                .join("\n"),
            BodyPayload::Binary { file_path } if file_path.is_empty() => String::new(),
            BodyPayload::Binary { file_path } => format!("@{}", resolve(file_path)),
        },
        ProtocolId::GraphQl => graphql_body(
            &resolve(&request.document.body),
            &resolve(&request.variables),
        ),
        ProtocolId::Grpc | ProtocolId::WebSocket => resolve(&request.document.body),
    };
    (!text.is_empty()).then_some(text)
}

/// The JSON object a GraphQL request posts. Variables that are not JSON (a
/// masked secret can break them) are shown as written, below the query.
fn graphql_body(query: &str, variables: &str) -> String {
    let parsed = if variables.trim().is_empty() {
        Some(serde_json::Value::Null)
    } else {
        serde_json::from_str::<serde_json::Value>(variables).ok()
    };
    match parsed {
        Some(variables) => serde_json::to_string_pretty(
            &serde_json::json!({ "query": query, "variables": variables }),
        )
        .unwrap_or_else(|_| query.to_string()),
        None => format!("{query}\n\n{variables}"),
    }
}

#[cfg(test)]
mod tests {
    use alcy_domain::{Authentication, Endpoint, FormDataField, RequestDocument, UrlEncodedField};

    use super::*;

    fn variables() -> Vec<EnvironmentVariable> {
        vec![
            EnvironmentVariable::new("user", "ana", false).unwrap(),
            EnvironmentVariable::new("token", "s3cret", true).unwrap(),
        ]
    }

    fn request(protocol: ProtocolId, body: &str) -> Request {
        Request::new(
            Endpoint::new("https://api.test").unwrap(),
            RequestDocument::new(protocol, body),
            "",
            Vec::new(),
            Authentication::None,
        )
    }

    #[test]
    fn resolves_a_raw_body_and_masks_secrets() {
        let request = request(
            ProtocolId::Rest,
            r#"{"user": "{{user}}", "token": "{{token}}", "x": "{{missing}}"}"#,
        );

        assert_eq!(
            request_body_for_display(&request, &variables()).as_deref(),
            Some(r#"{"user": "ana", "token": "••••••••", "x": "{{missing}}"}"#)
        );
    }

    #[test]
    fn keeps_long_values_whole() {
        let long = "a".repeat(1000);
        let variables = vec![EnvironmentVariable::new("long", long.clone(), false).unwrap()];

        assert_eq!(
            request_body_for_display(&request(ProtocolId::Rest, "{{long}}"), &variables),
            Some(long)
        );
    }

    #[test]
    fn an_empty_body_is_none() {
        assert_eq!(
            request_body_for_display(&request(ProtocolId::Rest, ""), &[]),
            None
        );
        let mut binary = request(ProtocolId::Rest, "");
        binary.body_payload = BodyPayload::Binary {
            file_path: String::new(),
        };
        assert_eq!(request_body_for_display(&binary, &[]), None);
    }

    #[test]
    fn lists_enabled_form_fields_one_per_line() {
        let mut urlencoded = request(ProtocolId::Rest, "");
        urlencoded.body_payload = BodyPayload::UrlEncoded(vec![
            UrlEncodedField {
                name: "user".to_string(),
                value: "{{user}}".to_string(),
                enabled: true,
            },
            UrlEncodedField {
                name: "off".to_string(),
                value: "x".to_string(),
                enabled: false,
            },
            UrlEncodedField {
                name: "token".to_string(),
                value: "{{token}}".to_string(),
                enabled: true,
            },
        ]);
        assert_eq!(
            request_body_for_display(&urlencoded, &variables()).as_deref(),
            Some("user=ana\ntoken=••••••••")
        );

        let mut form = request(ProtocolId::Rest, "");
        form.body_payload = BodyPayload::FormData(vec![
            FormDataField {
                name: "name".to_string(),
                enabled: true,
                value: FormDataFieldValue::Text("{{user}}".to_string()),
            },
            FormDataField {
                name: "avatar".to_string(),
                enabled: true,
                value: FormDataFieldValue::File {
                    file_path: "img/a.png".to_string(),
                },
            },
        ]);
        assert_eq!(
            request_body_for_display(&form, &variables()).as_deref(),
            Some("name=ana\navatar=@img/a.png")
        );
    }

    #[test]
    fn a_graphql_body_is_the_posted_json() {
        let mut graphql = request(ProtocolId::GraphQl, "query { me }");
        graphql.variables = r#"{"user": "{{user}}"}"#.to_string();

        let body = request_body_for_display(&graphql, &variables()).unwrap();

        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&body).unwrap(),
            serde_json::json!({ "query": "query { me }", "variables": { "user": "ana" } })
        );
    }

    #[test]
    fn graphql_variables_that_are_not_json_follow_the_query() {
        let mut graphql = request(ProtocolId::GraphQl, "query { me }");
        graphql.variables = "{ broken".to_string();

        assert_eq!(
            request_body_for_display(&graphql, &[]).as_deref(),
            Some("query { me }\n\n{ broken")
        );
    }
}
