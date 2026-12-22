//! Authentication of the source formats. The types are the same in all of
//! them; only the names of the fields change.

use alcy_domain::Authentication;

use crate::session::ImportWarningCode;
use crate::support::{append_query, normalize_templates, single_line};

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ImportedAuth {
    Inherit,
    Own(Authentication),
    /// An API key in the query, which has no equal to inherit: it goes into
    /// the URL of the requests.
    Query(String, String),
}

pub(crate) struct MappedAuth {
    pub auth: ImportedAuth,
    pub warning: Option<ImportWarningCode>,
}

/// What a collection or folder passes on besides its [`Authentication`].
#[derive(Clone, Default)]
pub(crate) struct AuthScope {
    query: Option<(String, String)>,
}

impl ImportedAuth {
    pub fn into_scope(self, parent: &AuthScope) -> (Authentication, AuthScope) {
        match self {
            Self::Inherit => (Authentication::Inherit, parent.clone()),
            Self::Own(authentication) => (authentication, AuthScope::default()),
            Self::Query(name, value) => (
                Authentication::None,
                AuthScope {
                    query: Some((name, value)),
                },
            ),
        }
    }

    pub fn into_request(self, parent: &AuthScope, url: &mut String) -> Authentication {
        match self {
            Self::Inherit => {
                if let Some((name, value)) = &parent.query {
                    append_query(url, name, value);
                }
                Authentication::Inherit
            }
            Self::Own(authentication) => authentication,
            Self::Query(name, value) => {
                append_query(url, &name, &value);
                Authentication::None
            }
        }
    }
}

/// `field` returns the first of the given names that the source has.
pub(crate) fn map_auth(kind: &str, field: &dyn Fn(&[&str]) -> Option<String>) -> MappedAuth {
    let text = |names: &[&str]| normalize_templates(&field(names).unwrap_or_default());
    let own = |authentication| MappedAuth {
        auth: ImportedAuth::Own(authentication),
        warning: None,
    };
    match kind {
        "" | "inherit" => MappedAuth {
            auth: ImportedAuth::Inherit,
            warning: None,
        },
        "none" | "noauth" => own(Authentication::None),
        "bearer" => own(token(text(&["token"]), &text(&["prefix"]))),
        "basic" => own(Authentication::Basic {
            username: text(&["username"]),
            password: text(&["password"]),
        }),
        "digest" => own(Authentication::Digest {
            username: text(&["username"]),
            password: text(&["password"]),
        }),
        "apikey" => {
            let name = single_line(&text(&["key"])).trim().to_string();
            let value = single_line(&text(&["value"]));
            if name.is_empty() {
                return own(Authentication::None);
            }
            match text(&["in", "addTo", "placement"]).as_str() {
                "query" | "queryParams" | "queryparams" => MappedAuth {
                    auth: ImportedAuth::Query(name, value),
                    warning: None,
                },
                "cookie" => own(Authentication::CustomHeader {
                    name: "Cookie".to_string(),
                    value: format!("{name}={value}"),
                }),
                _ => own(Authentication::CustomHeader { name, value }),
            }
        }
        "oauth2" => {
            if text(&["grant_type", "grantType", "flow"]) == "client_credentials" {
                return own(Authentication::OAuth2ClientCredentials {
                    client_id: text(&["clientId", "client_id"]),
                    client_secret: text(&["clientSecret", "client_secret"]),
                    token_url: text(&["accessTokenUrl", "access_token_url", "token_url"]),
                    scope: text(&["scope"]),
                });
            }
            let saved = text(&["accessToken", "access_token"]);
            if saved.is_empty() {
                return unsupported();
            }
            MappedAuth {
                auth: ImportedAuth::Own(token(saved, &text(&["headerPrefix", "tokenPrefix"]))),
                warning: Some(ImportWarningCode::SavedTokenOnly),
            }
        }
        _ => unsupported(),
    }
}

fn unsupported() -> MappedAuth {
    MappedAuth {
        auth: ImportedAuth::Own(Authentication::None),
        warning: Some(ImportWarningCode::UnsupportedAuthentication),
    }
}

fn token(token: String, prefix: &str) -> Authentication {
    let prefix = prefix.trim();
    if prefix.is_empty() || prefix.eq_ignore_ascii_case("bearer") {
        return Authentication::Bearer { token };
    }
    Authentication::CustomHeader {
        name: "Authorization".to_string(),
        value: format!("{prefix} {token}"),
    }
}
