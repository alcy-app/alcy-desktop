//! Bearer token of the local MCP server (ADR 0083): 32 random bytes as hex,
//! kept in the system keyring. Alcy creates it; the person pastes it into
//! the agent they run.

use alcy_domain::MCP_SERVER_TOKEN_KEY;

use crate::{CredentialError, CredentialStore};

const TOKEN_BYTES: usize = 32;

/// The stored token, created on first use.
pub fn mcp_server_token(credentials: &dyn CredentialStore) -> Result<String, CredentialError> {
    match credentials.load(MCP_SERVER_TOKEN_KEY)? {
        Some(token) if is_valid(&token) => Ok(token),
        _ => rotate_mcp_server_token(credentials),
    }
}

/// Replaces the token; the previous one stops working once the server
/// restarts with the new one.
pub fn rotate_mcp_server_token(
    credentials: &dyn CredentialStore,
) -> Result<String, CredentialError> {
    let mut bytes = [0u8; TOKEN_BYTES];
    getrandom::fill(&mut bytes)
        .map_err(|error| CredentialError::Failed(format!("no system randomness: {error}")))?;
    let token: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    credentials.save(MCP_SERVER_TOKEN_KEY, &token)?;
    Ok(token)
}

fn is_valid(token: &str) -> bool {
    token.len() == TOKEN_BYTES * 2 && token.bytes().all(|byte| byte.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::*;

    #[derive(Default)]
    struct Memory(Mutex<HashMap<String, String>>);

    impl CredentialStore for Memory {
        fn load(&self, key: &str) -> Result<Option<String>, CredentialError> {
            Ok(self.0.lock().unwrap().get(key).cloned())
        }
        fn save(&self, key: &str, secret: &str) -> Result<(), CredentialError> {
            self.0.lock().unwrap().insert(key.into(), secret.into());
            Ok(())
        }
        fn delete(&self, key: &str) -> Result<(), CredentialError> {
            self.0.lock().unwrap().remove(key);
            Ok(())
        }
    }

    #[test]
    fn the_token_is_created_once_kept_and_replaced_on_rotation() {
        let store = Memory::default();
        let first = mcp_server_token(&store).unwrap();
        assert!(is_valid(&first));
        assert_eq!(mcp_server_token(&store).unwrap(), first);
        let second = rotate_mcp_server_token(&store).unwrap();
        assert_ne!(second, first);
        assert_eq!(mcp_server_token(&store).unwrap(), second);
    }

    #[test]
    fn a_damaged_stored_token_is_replaced() {
        let store = Memory::default();
        store.save(MCP_SERVER_TOKEN_KEY, "short").unwrap();
        let token = mcp_server_token(&store).unwrap();
        assert!(is_valid(&token));
    }
}
