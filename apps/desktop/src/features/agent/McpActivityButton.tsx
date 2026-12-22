import { useEffect, useRef, useState, type FocusEvent } from 'react'
import { useLanguage } from '../../shared/i18n/use-language'
import { Button } from '../../shared/ui/Button'
import { TerminalIcon } from '../../shared/ui/icons'
import { useTooltip } from '../../shared/ui/use-tooltip'
import { useExitMotionRef } from '../../shared/ui/motion/exit-motion'
import { ToolCallCard } from './AgentMessageList'
import { ApprovalModePicker } from './ApprovalModePicker'
import type { AgentApprovalMode } from './use-agent-approval-mode'
import type { McpToolCall } from './use-mcp-bridge'
import './agent.css'
import './mcp-activity.css'

interface McpActivityButtonProps {
  calls: McpToolCall[]
  pendingApprovals: number
  url: string
  /** Approval mode of the external agents, apart from the chat's. */
  approvalMode: AgentApprovalMode
  onApprovalModeChange: (mode: AgentApprovalMode) => void
  onApprove: (id: string) => void
  onDecline: (id: string) => void
  onRevert: (id: string) => void
  onClearFinished: () => void
}

/** Status bar button of the local MCP server (ADR 0083): external agents' calls and their approvals. */
export function McpActivityButton({ calls, pendingApprovals, url, approvalMode, onApprovalModeChange, onApprove, onDecline, onRevert, onClearFinished }: McpActivityButtonProps) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const hostRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const exitRef = useExitMotionRef<HTMLDivElement>()
  const autoApprove = approvalMode === 'autoApprove'
  const label = pendingApprovals > 0
    ? t('mcp.activity.ariaPending', { count: pendingApprovals })
    : autoApprove ? t('mcp.activity.ariaAutoApprove') : t('mcp.activity.aria')
  const tooltip = useTooltip(label, { side: 'top', enabled: !open })
  const newestFirst = [...calls].reverse()
  const hasFinished = calls.some((call) => call.state !== 'awaitingApproval' && call.state !== 'running')

  // A click on something that takes no focus (the editor, an empty area) also closes it.
  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (!hostRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [open])

  const closeOnBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false)
  }

  return (
    <div
      ref={hostRef}
      className="mcp-activity-host"
      onBlur={closeOnBlur}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false)
          buttonRef.current?.focus()
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className="mcp-activity-button"
        data-pending={pendingApprovals > 0}
        data-auto-approve={autoApprove}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        {...tooltip.triggerProps}
        onClick={() => setOpen((current) => !current)}
      >
        <TerminalIcon size={14} />
        {pendingApprovals > 0 && <span className="rw-statusbar-count">{pendingApprovals}</span>}
      </button>
      {tooltip.tooltip}

      {open && (
        <div ref={exitRef} className="mcp-activity-popup" role="dialog" aria-label={t('mcp.activity.title')} tabIndex={-1}>
          <header className="mcp-activity-header">
            <span>{t('mcp.activity.title')}</span>
            {hasFinished && <Button variant="ghost" onClick={onClearFinished}>{t('mcp.activity.clear')}</Button>}
          </header>
          <p className="mcp-activity-address">
            {t('mcp.activity.listening')} <code>{url}</code>
          </p>
          {newestFirst.length === 0 ? (
            <p className="mcp-activity-empty">{t('mcp.activity.empty')}</p>
          ) : (
            <div className="mcp-activity-list">
              {newestFirst.map((call) => (
                <ToolCallCard key={call.id} item={call} onApprove={onApprove} onDecline={onDecline} onRevert={onRevert} />
              ))}
            </div>
          )}
          <footer className="mcp-activity-footer">
            <ApprovalModePicker mode={approvalMode} onChange={onApprovalModeChange} />
          </footer>
        </div>
      )}
    </div>
  )
}
