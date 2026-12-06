//! Local MCP server for external agents (ADR 0083). An agent the person runs
//! themselves (Claude Code, Codex…) connects over Streamable HTTP on
//! loopback, with a bearer token, and calls the same tools as the agent
//! panel. Calls go through the `AgentToolHost` port, so approval and secret
//! masking stay in the window.

mod protocol;
mod server;

pub use protocol::{
    CALL_TIMEOUT, Reply, SUPPORTED_PROTOCOL_VERSIONS, ServerIdentity, handle_body, tool_list,
};
pub use server::{
    MAX_BODY_BYTES, MAX_CONNECTIONS, MAX_HEADER_BYTES, MCP_PATH, McpServerHandle, start_mcp_server,
};
