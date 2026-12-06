import { Channel, invoke } from '@tauri-apps/api/core'
import type { AgentCommandError } from './agent-settings'
import type { AgentToolClass } from './agent-turn'
import { invokeResult } from './invoke-result'

/** Local MCP server for external agents (ADR 0083). */
export interface McpServerStatusDto {
  enabled: boolean
  port: number
  running: boolean
  /** Why an enabled server is not running (port in use, keyring…). */
  error: string | null
  url: string
}

export interface McpServerConnectionDto {
  url: string
  /** Only for the copy actions: it goes to the clipboard, never into the page. */
  token: string
}

export type McpEventDto =
  | { type: 'toolCallRequested'; waitId: string; callId: string; name: string; input: Record<string, unknown>; class: AgentToolClass }
  /** The agent left or the call timed out before the window answered. */
  | { type: 'toolCallCancelled'; waitId: string }
  | { type: 'statusChanged'; status: McpServerStatusDto }

export function getMcpServerStatus() {
  return invokeResult<McpServerStatusDto, never>('get_mcp_server_status')
}

export function saveMcpServerSettings(input: { enabled: boolean; port: number }) {
  return invokeResult<McpServerStatusDto, AgentCommandError>('save_mcp_server_settings', { input })
}

export function getMcpServerConnection() {
  return invokeResult<McpServerConnectionDto, AgentCommandError>('get_mcp_server_connection')
}

/** The previous token stops working at once. */
export function regenerateMcpServerToken() {
  return invokeResult<McpServerStatusDto, AgentCommandError>('regenerate_mcp_server_token')
}

/** The workbench receives external agents' tool calls until it detaches with the returned channel id. */
export async function attachMcpBridge(onEvent: (event: McpEventDto) => void): Promise<{ status: McpServerStatusDto; channelId: number } | null> {
  try {
    const channel = new Channel<McpEventDto>()
    channel.onmessage = onEvent
    const status = await invoke<McpServerStatusDto>('attach_mcp_bridge', { onEvent: channel })
    return { status, channelId: channel.id }
  } catch {
    return null
  }
}

export function detachMcpBridge(channelId: number) {
  return invokeResult<void, never>('detach_mcp_bridge', { input: { channelId } })
}
