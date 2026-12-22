import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useLanguage } from '../../shared/i18n/use-language'
import { Button } from '../../shared/ui/Button'
import { EmptyState } from '../../shared/ui/EmptyState'
import { IconButton } from '../../shared/ui/IconButton'
import { ClockIcon, CloseIcon, DetachPanelIcon, DockPanelIcon, GearIcon, PlusIcon, SparkleIcon, Spinner } from '../../shared/ui/icons'
import type { WorkbenchAgentHost } from './agent-host'
import { AgentComposer } from './AgentComposer'
import { AgentHistoryPopover } from './AgentHistoryPopover'
import { AgentMessageList } from './AgentMessageList'
import { AgentPillPicker } from './AgentPillPicker'
import { ApprovalModePicker } from './ApprovalModePicker'
import { agentReferenceResolver, openAgentReference } from './agent-references'
import { quoteContext, type AgentContextOption } from './agent-context'
import { SessionTokens } from './AgentTokens'
import { useAgentSession } from './use-agent-session'
import { isProviderUsable, useAgentSettings } from './use-agent-settings'
import { useAgentApprovalMode } from './use-agent-approval-mode'
import './agent.css'

interface AgentPanelProps {
  rootPath: string
  host: WorkbenchAgentHost
  /** Settings are open: the panel reloads the providers when they close. */
  settingsOpen: boolean
  onOpenSettings: () => void
  onClose: () => void
  /** The panel is detached, floating over the window. */
  floating?: boolean
  /** Detaches the panel, or docks it back. */
  onToggleFloating?: () => void
  /** Pressing the header (outside its buttons) starts moving the panel. */
  onHeaderPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void
}

/** Chat with the agent, docked around the main area of the workbench or floating over it (ADR 0064, specs 0143 and 0173). */
export function AgentPanel({ rootPath, host, settingsOpen, onOpenSettings, onClose, floating = false, onToggleFloating, onHeaderPointerDown }: AgentPanelProps) {
  const { t } = useLanguage()
  const { state, reload, setActiveProvider } = useAgentSettings()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [context, setContext] = useState<AgentContextOption[]>([])
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const historyButtonRef = useRef<HTMLButtonElement>(null)

  const closeHistory = () => {
    setHistoryOpen(false)
    historyButtonRef.current?.focus()
  }

  const wasSettingsOpen = useRef(settingsOpen)
  useEffect(() => {
    if (wasSettingsOpen.current && !settingsOpen) void reload()
    wasSettingsOpen.current = settingsOpen
  }, [reload, settingsOpen])

  const providers = state.status === 'ready' ? state.settings.providers.filter(isProviderUsable) : []
  const activeId = state.status === 'ready' ? state.settings.activeProviderId : null
  const provider = providers.find((candidate) => candidate.id === activeId) ?? null

  const { mode: approvalMode, setMode: setApprovalMode } = useAgentApprovalMode('chat')
  const session = useAgentSession({
    rootPath,
    host,
    providerId: provider?.id ?? null,
    model: provider?.model ?? '',
    defaultRequestName: t('collections.newRequestName'),
    autoApprove: approvalMode === 'autoApprove',
  })
  // Rebuilt each render so names follow renames and new items while chatting.
  const resolveReference = agentReferenceResolver(host)

  const toolbar = (
    <>
      {providers.length > 0 && (
        <AgentPillPicker
          options={providers.map((candidate) => ({ id: candidate.id, label: `${candidate.label} · ${candidate.model}`, icon: <SparkleIcon size={12} /> }))}
          selectedId={provider?.id ?? null}
          triggerLabel={provider?.label ?? t('agent.chooseProvider')}
          ariaLabel={t('agent.providerAria')}
          tooltip={provider ? `${provider.label} · ${provider.model}` : t('agent.chooseProvider')}
          disabled={session.running}
          action={{ label: t('agent.configureProviders'), onSelect: onOpenSettings }}
          onSelect={(id) => void setActiveProvider(id)}
        />
      )}
      <ApprovalModePicker mode={approvalMode} disabled={provider === null} onChange={setApprovalMode} />
    </>
  )

  return (
    <aside className="agent-panel" aria-label={t('agent.title')}>
      <header className={`agent-panel-header${onHeaderPointerDown ? ' panel-drag-header' : ''}`} onPointerDown={onHeaderPointerDown}>
        <h2 className="agent-panel-title" title={session.title ?? undefined}>
          {session.title ?? t('agent.newChat')}
        </h2>
        <div className="agent-panel-actions">
          <IconButton icon={<PlusIcon size={13} />} label={t('agent.newChat')} disabled={session.running} onClick={session.newChat} />
          <IconButton
            ref={historyButtonRef}
            icon={<ClockIcon size={13} />}
            label={t('agent.history.title')}
            aria-expanded={historyOpen}
            disabled={session.running}
            onClick={() => setHistoryOpen((open) => !open)}
          />
          <IconButton icon={<GearIcon size={13} />} label={t('agent.settings')} onClick={onOpenSettings} />
          {onToggleFloating && (
            <IconButton
              icon={floating ? <DockPanelIcon size={13} /> : <DetachPanelIcon size={13} />}
              label={floating ? t('panelDock.attach') : t('panelDock.detach')}
              onClick={onToggleFloating}
            />
          )}
          <IconButton icon={<CloseIcon size={13} />} label={t('agent.close')} onClick={onClose} />
        </div>
        {historyOpen && (
          <AgentHistoryPopover
            rootPath={rootPath}
            activeSessionId={session.sessionId}
            triggerRef={historyButtonRef}
            onClose={closeHistory}
            onDeleted={() => {}}
            onOpen={(id) => {
              setHistoryOpen(false)
              void session.openSession(id)
              composerRef.current?.focus()
            }}
          />
        )}
      </header>

      {state.status === 'loading' ? (
        <div className="agent-panel-placeholder">
          <Spinner size={14} />
        </div>
      ) : provider === null ? (
        <div className="agent-panel-placeholder agent-panel-setup">
          <EmptyState
            icon={<SparkleIcon size={20} />}
            title={t('agent.setup.title')}
            description={state.status === 'error' ? state.message : providers.length > 0 ? t('agent.setup.choose') : t('agent.setup.description')}
            action={providers.length === 0 && <Button onClick={onOpenSettings}>{t('agent.setup.action')}</Button>}
          />
        </div>
      ) : session.items.length === 0 ? (
        <div className="agent-panel-placeholder agent-panel-welcome">
          <EmptyState icon={<SparkleIcon size={20} />} title={t('agent.empty.title')} description={t('agent.empty.description')} />
          <div className="agent-suggestions" aria-label={t('agent.suggestions.aria')}>
            {(['create', 'explain', 'auth'] as const).map((suggestion) => (
              <Button key={suggestion} variant="ghost" className="agent-suggestion" onClick={() => {
                setDraft(t(`agent.suggestions.${suggestion}`))
                composerRef.current?.focus()
              }}>
                {t(`agent.suggestions.${suggestion}`)}
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <AgentMessageList
          items={session.items}
          running={session.running}
          compacting={session.compacting}
          onApprove={session.approve}
          onDecline={session.decline}
          onRevert={session.revert}
          onRetry={session.retry}
          onEditLast={session.editLast}
          onFollowUp={(text) => {
            void session.send(text, [])
            composerRef.current?.focus()
          }}
          onQuote={(text, label, kind) => {
            setContext((current) => [...current, quoteContext(text, label, kind)])
            composerRef.current?.focus()
          }}
          onOpenReference={(kind, id) => openAgentReference(host, kind, id)}
          resolveReference={resolveReference}
        />
      )}

      {session.tokens.input + session.tokens.output > 0 && <SessionTokens tokens={session.tokens} />}

      <AgentComposer
        host={host}
        text={draft}
        onTextChange={setDraft}
        context={context}
        onContextChange={setContext}
        textareaRef={composerRef}
        running={session.running}
        disabled={provider === null}
        footer={toolbar}
        onSend={(text, context) => void session.send(text, context)}
        onStop={session.stop}
        canCompact={session.sessionId !== null}
        onCommand={(command) => {
          if (command === 'clear') {
            session.newChat()
            setHistoryOpen(false)
          } else void session.compact()
        }}
      />
    </aside>
  )
}
