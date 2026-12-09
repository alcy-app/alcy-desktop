import { useCallback, useState } from 'react'

/** `automatic`: side effects wait for approval (default). `autoApprove`: every action runs without asking. */
export type AgentApprovalMode = 'automatic' | 'autoApprove'

/** Who the mode applies to: the agent panel or agents connected to the local MCP server (ADR 0083). */
export type ApprovalScope = 'chat' | 'mcp'

const STORAGE_KEYS: Record<ApprovalScope, string> = {
  chat: 'alcy:agent:approval-mode',
  mcp: 'alcy:mcp:approval-mode',
}

/** The mode saved on this machine for one scope; each scope starts at `automatic`. */
export function readApprovalMode(scope: ApprovalScope): AgentApprovalMode {
  try {
    return window.localStorage.getItem(STORAGE_KEYS[scope]) === 'autoApprove' ? 'autoApprove' : 'automatic'
  } catch {
    return 'automatic'
  }
}

/** The approval mode of one scope, remembered on this machine. */
export function useAgentApprovalMode(scope: ApprovalScope) {
  const [mode, setModeState] = useState<AgentApprovalMode>(() => readApprovalMode(scope))
  const setMode = useCallback((next: AgentApprovalMode) => {
    setModeState(next)
    try {
      window.localStorage.setItem(STORAGE_KEYS[scope], next)
    } catch {
      // Storage unavailable; the choice lasts for this session only.
    }
  }, [scope])
  return { mode, setMode }
}
