import { useCallback, useEffect, useRef, useState } from 'react'
import { submitAgentToolResult } from '../../bindings/agent-turn'
import { attachMcpBridge, detachMcpBridge, type McpEventDto, type McpServerStatusDto } from '../../bindings/mcp-server'
import { notifyWhenUnfocused } from '../../bindings/system-notification'
import { useLanguage } from '../../shared/i18n/use-language'
import type { WorkbenchAgentHost } from './agent-host'
import { toolLabel } from './agent-tool-labels'
import { runAgentTool, summarizeToolCall, toolNeedsApproval } from './agent-tools'
import { useAgentApprovalMode } from './use-agent-approval-mode'
import type { AgentChatItem } from './use-agent-session'

/** A call from an external agent; its id is the call's wait id. */
export type McpToolCall = Extract<AgentChatItem, { kind: 'tool' }>

/** Calls kept in the activity list; the oldest finished ones go first. */
export const MAX_MCP_CALLS = 50

type Approval = 'approved' | 'declined' | 'cancelled'

interface UseMcpBridgeOptions {
  host: WorkbenchAgentHost
  defaultRequestName: string
  enabled: boolean
}

function keepRecent(calls: McpToolCall[]): McpToolCall[] {
  if (calls.length <= MAX_MCP_CALLS) return calls
  const drop = calls.length - MAX_MCP_CALLS
  let dropped = 0
  return calls.filter((call) => {
    if (dropped >= drop || call.state === 'awaitingApproval' || call.state === 'running') return true
    dropped += 1
    return false
  })
}

/**
 * Runs the tool calls of agents connected to the local MCP server (ADR 0083)
 * on this workbench, with the chat's approval cards, reverts and secret masking.
 * The approval mode is its own, apart from the chat's.
 */
export function useMcpBridge({ host, defaultRequestName, enabled }: UseMcpBridgeOptions) {
  const { t } = useLanguage()
  const [status, setStatus] = useState<McpServerStatusDto | null>(null)
  const [calls, setCalls] = useState<McpToolCall[]>([])
  const approvalsRef = useRef(new Map<string, (approval: Approval) => void>())
  const revertsRef = useRef(new Map<string, () => void | boolean>())
  // Calls use the latest host and name, not those of the render that attached.
  const hostRef = useRef(host)
  const defaultNameRef = useRef(defaultRequestName)
  const tRef = useRef(t)
  const { mode: approvalMode, setMode: setApprovalMode } = useAgentApprovalMode('mcp')
  const autoApproveRef = useRef(approvalMode === 'autoApprove')
  useEffect(() => {
    hostRef.current = host
    defaultNameRef.current = defaultRequestName
    tRef.current = t
    autoApproveRef.current = approvalMode === 'autoApprove'
  })

  const updateCall = useCallback((id: string, patch: Partial<McpToolCall>) => {
    setCalls((current) => current.map((call) => (call.id === id ? { ...call, ...patch } : call)))
  }, [])

  const handleToolCall = useCallback(
    async (event: Extract<McpEventDto, { type: 'toolCallRequested' }>) => {
      const id = event.waitId
      const gated = event.class === 'sideEffect' || toolNeedsApproval(event.name, event.input, hostRef.current)
      const needsApproval = gated && !autoApproveRef.current
      let fingerprint: string | undefined
      try { if (needsApproval) fingerprint = hostRef.current.resources?.fingerprint(event.name, event.input) } catch { /* Invalid targets are reported by the executor. */ }
      const summary = summarizeToolCall(event.name, event.input, hostRef.current)
      setCalls((current) => keepRecent([
        ...current,
        { kind: 'tool', id, name: event.name, toolClass: event.class, summary, state: needsApproval ? 'awaitingApproval' : 'running', canRevert: false, autoApproved: gated && !needsApproval },
      ]))
      if (needsApproval) {
        void notifyWhenUnfocused(tRef.current('agent.notify.approvalTitle'), [toolLabel(event.name, tRef.current), summary].filter(Boolean).join(' · '))
        const approval = await new Promise<Approval>((resolve) => approvalsRef.current.set(id, resolve))
        approvalsRef.current.delete(id)
        if (approval === 'cancelled') return
        if (approval === 'declined') {
          updateCall(id, { state: 'declined' })
          await submitAgentToolResult(event.waitId, 'The user declined this action. Ask what they want instead of retrying it.', true)
          return
        }
        updateCall(id, { state: 'running' })
      }
      if (fingerprint !== undefined) {
        let current: string | undefined
        try { current = hostRef.current.resources?.fingerprint(event.name, event.input) } catch { current = undefined }
        if (current !== fingerprint) {
          updateCall(id, { state: 'failed' })
          await submitAgentToolResult(event.waitId, 'The resource changed while awaiting approval. Read it again and propose an updated action.', true)
          return
        }
      }
      const outcome = await runAgentTool(event.name, event.input, hostRef.current, defaultNameRef.current)
      if (outcome.revert) revertsRef.current.set(id, outcome.revert)
      updateCall(id, { state: outcome.isError ? 'failed' : 'done', canRevert: outcome.revert !== undefined })
      await submitAgentToolResult(event.waitId, outcome.content, outcome.isError)
    },
    [updateCall],
  )

  const handleEvent = useCallback(
    (event: McpEventDto) => {
      switch (event.type) {
        case 'toolCallRequested':
          void handleToolCall(event)
          return
        case 'toolCallCancelled': {
          const resolve = approvalsRef.current.get(event.waitId)
          if (!resolve) return
          resolve('cancelled')
          updateCall(event.waitId, { state: 'cancelled' })
          return
        }
        case 'statusChanged':
          setStatus(event.status)
          return
      }
    },
    [handleToolCall, updateCall],
  )

  useEffect(() => {
    if (!enabled) return
    let active = true
    let channelId: number | null = null
    void attachMcpBridge((event) => {
      if (active) handleEvent(event)
    }).then((attached) => {
      if (!attached) return
      if (!active) {
        void detachMcpBridge(attached.channelId)
        return
      }
      channelId = attached.channelId
      setStatus(attached.status)
    })
    const approvals = approvalsRef.current
    return () => {
      active = false
      // The agent learns at once instead of waiting for its timeout.
      for (const [waitId, resolve] of approvals) {
        resolve('cancelled')
        void submitAgentToolResult(waitId, 'The workspace was closed in Alcy before the user answered.', true)
      }
      approvals.clear()
      if (channelId !== null) void detachMcpBridge(channelId)
    }
  }, [enabled, handleEvent])

  const resolveApproval = useCallback((id: string, approved: boolean) => {
    approvalsRef.current.get(id)?.(approved ? 'approved' : 'declined')
  }, [])

  // Switching to auto-approval also approves what is already waiting.
  useEffect(() => {
    if (approvalMode !== 'autoApprove') return
    for (const [id, resolve] of approvalsRef.current) {
      updateCall(id, { autoApproved: true })
      resolve('approved')
    }
  }, [approvalMode, updateCall])

  const revert = useCallback(
    (id: string) => {
      const undo = revertsRef.current.get(id)
      if (!undo) return
      revertsRef.current.delete(id)
      if (undo() === false) {
        updateCall(id, { canRevert: false })
        return
      }
      updateCall(id, { state: 'reverted', canRevert: false })
    },
    [updateCall],
  )

  /** Drops finished calls from the list; waiting ones stay. */
  const clearFinished = useCallback(() => {
    setCalls((current) => {
      const kept = current.filter((call) => call.state === 'awaitingApproval' || call.state === 'running')
      for (const id of revertsRef.current.keys()) if (!kept.some((call) => call.id === id)) revertsRef.current.delete(id)
      return kept
    })
  }, [])

  return {
    status,
    calls,
    pendingApprovals: calls.filter((call) => call.state === 'awaitingApproval').length,
    approvalMode,
    setApprovalMode,
    approve: (id: string) => resolveApproval(id, true),
    decline: (id: string) => resolveApproval(id, false),
    revert,
    clearFinished,
  }
}
