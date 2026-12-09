import type { ReactNode } from 'react'
import { useLanguage } from '../../shared/i18n/use-language'
import { CheckIcon, LockIcon } from '../../shared/ui/icons'
import { AgentPillPicker } from './AgentPillPicker'
import type { AgentApprovalMode } from './use-agent-approval-mode'

const APPROVAL_MODES: AgentApprovalMode[] = ['automatic', 'autoApprove']
const APPROVAL_ICONS: Record<AgentApprovalMode, ReactNode> = { automatic: <LockIcon size={12} />, autoApprove: <CheckIcon size={12} /> }

interface ApprovalModePickerProps {
  mode: AgentApprovalMode
  disabled?: boolean
  onChange: (mode: AgentApprovalMode) => void
}

/** Pill that picks an approval mode; the chat and the MCP server each keep their own. */
export function ApprovalModePicker({ mode, disabled = false, onChange }: ApprovalModePickerProps) {
  const { t } = useLanguage()
  return (
    <AgentPillPicker
      options={APPROVAL_MODES.map((option) => ({
        id: option,
        label: t(`agent.approvalMode.${option}`),
        icon: APPROVAL_ICONS[option],
        detail: t(`agent.approvalMode.${option}Detail`),
      }))}
      selectedId={mode}
      triggerLabel={t(`agent.approvalMode.${mode}`)}
      ariaLabel={t('agent.approvalMode.aria')}
      tooltip={t(`agent.approvalMode.${mode}Detail`)}
      disabled={disabled}
      tone={mode === 'autoApprove' ? 'warning' : undefined}
      onSelect={(next) => onChange(next as AgentApprovalMode)}
    />
  )
}
