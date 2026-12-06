/** Shown in place of the token: it is only read for the clipboard. */
export const MASKED_TOKEN = '••••••••••••••••'

/** Same default as the backend (`DEFAULT_MCP_SERVER_PORT`). */
export const DEFAULT_MCP_SERVER_PORT = 47820

/** Registers Alcy in Claude Code for every project of the person (user scope). */
export function claudeCodeCommand(url: string, token: string): string {
  return `claude mcp add --transport http --scope user alcy ${url} --header "Authorization: Bearer ${token}"`
}

/** A `~/.codex/config.toml` entry. Codex gives a tool 60 s by default; approvals may take longer. */
export function codexConfiguration(url: string, token: string): string {
  return `[mcp_servers.alcy]\nurl = "${url}"\nhttp_headers = { "Authorization" = "Bearer ${token}" }\ntool_timeout_sec = 600\n`
}

/** The common `mcpServers` JSON for other clients that speak MCP over Streamable HTTP. */
export function genericConfiguration(url: string, token: string): string {
  return JSON.stringify({ mcpServers: { alcy: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)
}
