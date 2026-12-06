use thiserror::Error;

/// Wire format a provider speaks. The agent loop is the same for both; only
/// the adapter changes (ADR 0064).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentProviderKind {
    /// Anthropic Messages API (`POST {base}/v1/messages`).
    Anthropic,
    /// OpenAI Chat Completions (`POST {base}/chat/completions`): OpenCode Zen,
    /// Ollama, LM Studio and other compatible servers.
    OpenAiCompatible,
}

/// A configured model provider. The API key is not part of it: it lives in
/// the system keyring under `agent_credential_key(id)`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentProvider {
    pub id: String,
    pub kind: AgentProviderKind,
    pub label: String,
    pub base_url: String,
    /// Model used when the chat does not pick another one. May be empty for
    /// a custom provider until the user chooses one.
    pub model: String,
}

pub const MAX_AGENT_PROVIDERS: usize = 16;

/// Agent preferences: the providers and which one new chats use. It starts
/// empty: every provider is added by the user from a preset. `None`
/// means the agent has not been set up; nothing is sent anywhere until the
/// user picks a provider.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AgentSettings {
    pub providers: Vec<AgentProvider>,
    pub active_provider_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum AgentSettingsError {
    #[error("provider id must be non-empty and use only letters, digits, '-' or '_'")]
    InvalidId,
    #[error("provider id '{0}' is repeated")]
    DuplicateId(String),
    #[error("provider '{0}' needs a base URL starting with http:// or https://")]
    InvalidBaseUrl(String),
    #[error("at most {MAX_AGENT_PROVIDERS} providers are allowed")]
    TooManyProviders,
    #[error("the active provider '{0}' does not exist")]
    UnknownActiveProvider(String),
}

impl AgentSettings {
    /// Trims the fields and checks ids, URLs and the active provider.
    pub fn validated(mut self) -> Result<Self, AgentSettingsError> {
        if self.providers.len() > MAX_AGENT_PROVIDERS {
            return Err(AgentSettingsError::TooManyProviders);
        }
        let mut seen = Vec::with_capacity(self.providers.len());
        for provider in &mut self.providers {
            provider.id = provider.id.trim().to_string();
            provider.label = provider.label.trim().to_string();
            provider.base_url = provider.base_url.trim().trim_end_matches('/').to_string();
            provider.model = provider.model.trim().to_string();
            if !is_valid_id(&provider.id) {
                return Err(AgentSettingsError::InvalidId);
            }
            if seen.contains(&provider.id) {
                return Err(AgentSettingsError::DuplicateId(provider.id.clone()));
            }
            if !has_http_host(&provider.base_url) {
                return Err(AgentSettingsError::InvalidBaseUrl(provider.id.clone()));
            }
            if provider.label.is_empty() {
                provider.label = provider.id.clone();
            }
            seen.push(provider.id.clone());
        }
        if let Some(active) = &self.active_provider_id
            && !seen.contains(active)
        {
            return Err(AgentSettingsError::UnknownActiveProvider(active.clone()));
        }
        Ok(self)
    }

    pub fn provider(&self, id: &str) -> Option<&AgentProvider> {
        self.providers.iter().find(|provider| provider.id == id)
    }
}

/// Keyring entry holding a provider's API key.
pub fn agent_credential_key(provider_id: &str) -> String {
    format!("agent:{provider_id}")
}

fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn has_http_host(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    ["http://", "https://"]
        .iter()
        .any(|scheme| lower.starts_with(scheme) && lower.len() > scheme.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn provider(id: &str, base_url: &str) -> AgentProvider {
        AgentProvider {
            id: id.into(),
            kind: AgentProviderKind::Anthropic,
            label: "Claude".into(),
            base_url: base_url.into(),
            model: "claude-sonnet-5-5".into(),
        }
    }

    fn settings(providers: Vec<AgentProvider>) -> AgentSettings {
        AgentSettings {
            providers,
            active_provider_id: None,
        }
    }

    #[test]
    fn starts_without_providers() {
        assert_eq!(
            AgentSettings::default().validated().unwrap().providers,
            vec![]
        );
    }

    #[test]
    fn trims_and_drops_the_trailing_slash() {
        let settings = settings(vec![provider("claude", "  https://api.anthropic.com/ ")])
            .validated()
            .unwrap();
        assert_eq!(settings.providers[0].base_url, "https://api.anthropic.com");
    }

    #[test]
    fn rejects_bad_urls_ids_and_active_provider() {
        assert_eq!(
            settings(vec![provider("claude", "ftp://example.com")]).validated(),
            Err(AgentSettingsError::InvalidBaseUrl("claude".into()))
        );
        assert_eq!(
            settings(vec![
                provider("claude", "https://api.anthropic.com"),
                provider("claude", "https://api.anthropic.com"),
            ])
            .validated(),
            Err(AgentSettingsError::DuplicateId("claude".into()))
        );
        assert_eq!(
            settings(vec![provider("a b", "https://api.anthropic.com")]).validated(),
            Err(AgentSettingsError::InvalidId)
        );
        let missing = AgentSettings {
            active_provider_id: Some("missing".into()),
            ..AgentSettings::default()
        };
        assert_eq!(
            missing.validated(),
            Err(AgentSettingsError::UnknownActiveProvider("missing".into()))
        );
    }

    #[test]
    fn credential_key_is_namespaced() {
        assert_eq!(agent_credential_key("claude"), "agent:claude");
    }
}

/// Port the local MCP server uses unless the user picks another (ADR 0083).
pub const DEFAULT_MCP_SERVER_PORT: u16 = 47_820;
const MIN_MCP_SERVER_PORT: u16 = 1024;

/// Local MCP server for external agents (ADR 0083). Off until the user turns
/// it on. The token is not part of it: it lives in the keyring under
/// `MCP_SERVER_TOKEN_KEY`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct McpServerSettings {
    pub enabled: bool,
    pub port: u16,
}

impl Default for McpServerSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_MCP_SERVER_PORT,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("the port must be between {MIN_MCP_SERVER_PORT} and 65535")]
pub struct InvalidMcpServerPort;

impl McpServerSettings {
    /// Ports below 1024 need privileges on most systems.
    pub fn validated(self) -> Result<Self, InvalidMcpServerPort> {
        if self.port < MIN_MCP_SERVER_PORT {
            return Err(InvalidMcpServerPort);
        }
        Ok(self)
    }
}

/// Keyring entry holding the MCP server's bearer token. Provider ids cannot
/// contain ':', so it never meets an `agent:<id>` entry.
pub const MCP_SERVER_TOKEN_KEY: &str = "mcp-server:token";

#[cfg(test)]
mod mcp_server_tests {
    use super::*;

    #[test]
    fn starts_off_on_the_default_port_and_refuses_privileged_ports() {
        assert_eq!(
            McpServerSettings::default(),
            McpServerSettings {
                enabled: false,
                port: DEFAULT_MCP_SERVER_PORT
            }
        );
        let privileged = McpServerSettings {
            enabled: true,
            port: 80,
        };
        assert_eq!(privileged.validated(), Err(InvalidMcpServerPort));
        let ok = McpServerSettings {
            enabled: true,
            port: 1024,
        };
        assert_eq!(ok.validated(), Ok(ok));
    }
}
