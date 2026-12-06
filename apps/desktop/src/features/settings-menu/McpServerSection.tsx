import { useEffect, useId, useRef, useState } from 'react'
import { getMcpServerConnection, getMcpServerStatus, regenerateMcpServerToken, saveMcpServerSettings, type McpServerStatusDto } from '../../bindings/mcp-server'
import { useLanguage } from '../../shared/i18n/use-language'
import { Button } from '../../shared/ui/Button'
import { IconButton } from '../../shared/ui/IconButton'
import { InlineAlert } from '../../shared/ui/InlineAlert'
import { Input } from '../../shared/ui/Input'
import { SegmentedControl } from '../../shared/ui/SegmentedControl'
import { AlertIcon, CheckIcon, CopyIcon, LockIcon, RefreshIcon, TerminalIcon } from '../../shared/ui/icons'
import { agentErrorMessage } from '../agent/use-agent-session'
import { DEFAULT_MCP_SERVER_PORT, MASKED_TOKEN, claudeCodeCommand, codexConfiguration, genericConfiguration } from './mcp-server-config'
import { useSettingsAction } from './settings-actions'

const MIN_PORT = 1024
/** How long a copy button shows "Copied". */
const COPIED_FOR_MS = 2000

function parsePort(text: string): number | null {
  if (!/^\d{1,5}$/.test(text.trim())) return null
  const port = Number(text.trim())
  return port >= MIN_PORT && port <= 65535 ? port : null
}

type Client = 'claude' | 'codex' | 'generic'

const CLIENT_SNIPPET: Record<Client, (url: string, token: string) => string> = {
  claude: claudeCodeCommand,
  codex: codexConfiguration,
  generic: genericConfiguration,
}

const CLIENT_TEXT = {
  claude: { hint: 'settings.mcp.claudeHint', copy: 'settings.mcp.copyClaude' },
  codex: { hint: 'settings.mcp.codexHint', copy: 'settings.mcp.copyCodex' },
  generic: { hint: 'settings.mcp.genericHint', copy: 'settings.mcp.copyGeneric' },
} as const
type CopyTarget = 'address' | 'snippet' | 'token'
type ServerState = 'loading' | 'off' | 'running' | 'failed' | 'pending'

function serverState(status: McpServerStatusDto | null, dirty: boolean): ServerState {
  if (status === null) return 'loading'
  if (dirty) return 'pending'
  if (!status.enabled) return 'off'
  return status.running ? 'running' : 'failed'
}

const PILL_TONE: Record<ServerState, string | undefined> = {
  loading: undefined,
  off: undefined,
  running: 'success',
  failed: 'warning',
  pending: 'accent',
}

/** Local MCP server (ADR 0083): lets an agent the person runs (Claude Code, Codex) use Alcy's tools. */
export function McpServerSection() {
  const { t } = useLanguage()
  const id = useId()
  const [status, setStatus] = useState<McpServerStatusDto | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [portText, setPortText] = useState(String(DEFAULT_MCP_SERVER_PORT))
  const [client, setClient] = useState<Client>('claude')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<CopyTarget | null>(null)
  const [confirmingRegenerate, setConfirmingRegenerate] = useState(false)
  const [regenerated, setRegenerated] = useState(false)
  const copiedTimer = useRef<number | undefined>(undefined)

  const sync = (next: McpServerStatusDto) => {
    setStatus(next)
    setEnabled(next.enabled)
    setPortText(String(next.port))
  }

  useEffect(() => {
    let cancelled = false
    void getMcpServerStatus().then((result) => {
      if (!cancelled && result.ok) sync(result.value)
    })
    return () => {
      cancelled = true
      window.clearTimeout(copiedTimer.current)
    }
  }, [])

  const port = parsePort(portText)
  const dirty = status !== null && (enabled !== status.enabled || port !== status.port)
  const state = serverState(status, dirty)

  const apply = async () => {
    if (port === null) return false
    setBusy(true)
    setError(null)
    try {
      const result = await saveMcpServerSettings({ enabled, port })
      if (!result.ok) {
        setError(agentErrorMessage(result.error, t))
        return false
      }
      sync(result.value)
      return true
    } finally {
      setBusy(false)
    }
  }

  useSettingsAction({
    dirty,
    isDefault: !enabled && port === DEFAULT_MCP_SERVER_PORT,
    // Only its own save blocks the page: a status that never loads keeps the card idle (not dirty).
    blocked: busy,
    invalid: port === null,
    apply,
    restore: () => {
      setEnabled(false)
      setPortText(String(DEFAULT_MCP_SERVER_PORT))
    },
  })

  const copy = async (target: CopyTarget) => {
    setError(null)
    let text = status?.url ?? ''
    if (target !== 'address') {
      // The token is read only now, for the clipboard; the page shows a mask.
      const result = await getMcpServerConnection()
      if (!result.ok) {
        setError(agentErrorMessage(result.error, t))
        return
      }
      const { url, token } = result.value
      text = target === 'token' ? token : CLIENT_SNIPPET[client](url, token)
    }
    try {
      await navigator.clipboard.writeText(text)
      setCopied(target)
      window.clearTimeout(copiedTimer.current)
      copiedTimer.current = window.setTimeout(() => setCopied(null), COPIED_FOR_MS)
    } catch {
      setError(t('settings.mcp.copyError'))
    }
  }

  const regenerate = async () => {
    setBusy(true)
    setError(null)
    try {
      const result = await regenerateMcpServerToken()
      if (!result.ok) {
        setError(agentErrorMessage(result.error, t))
        return
      }
      sync(result.value)
      setConfirmingRegenerate(false)
      setRegenerated(true)
    } finally {
      setBusy(false)
    }
  }

  const live = state === 'running' && status !== null
  const snippet = live ? CLIENT_SNIPPET[client](status.url, MASKED_TOKEN) : ''

  return (
    <section className="settings-mcp" data-state={state} data-setting="agent-mcp-server" tabIndex={-1} aria-labelledby={`${id}-title`}>
      <header className="settings-mcp-header">
        <span className="settings-agent-card-icon" aria-hidden="true"><TerminalIcon size={14} /></span>
        <span className="settings-agent-card-title">
          <span id={`${id}-title`} className="settings-agent-card-name">{t('settings.mcp.title')}</span>
          <span className="settings-mcp-tagline">{t('settings.mcp.tagline')}</span>
        </span>
        {state !== 'loading' && (
          <span className="settings-agent-pill settings-mcp-pill" data-tone={PILL_TONE[state]} role="status">
            {state === 'running' && <span className="settings-mcp-dot" aria-hidden="true" />}
            {state === 'failed' && <AlertIcon size={10} />}
            {t(`settings.mcp.state.${state}`)}
          </span>
        )}
        <button
          type="button"
          role="switch"
          className="settings-mcp-switch"
          aria-checked={enabled}
          aria-label={t('settings.mcp.enable')}
          disabled={status === null || busy}
          onClick={() => setEnabled((current) => !current)}
        >
          <span className="settings-mcp-switch-thumb" aria-hidden="true" />
        </button>
      </header>

      <div className="settings-mcp-body">
        <p className="settings-mcp-intro">{t('settings.mcp.subtitle')}</p>

        {state === 'pending' && <p className="settings-mcp-note">{t(enabled ? 'settings.mcp.applyToStart' : 'settings.mcp.applyToStop')}</p>}

        {state === 'failed' && status?.error && <InlineAlert>{t('settings.mcp.startError', { message: status.error })}</InlineAlert>}

        {!live && (
          <ol className="settings-mcp-steps">
            {(['enable', 'connect', 'approve'] as const).map((step, index) => (
              <li key={step} className="settings-mcp-step">
                <span className="settings-mcp-step-number" aria-hidden="true">{index + 1}</span>
                <span>{t(`settings.mcp.steps.${step}`)}</span>
              </li>
            ))}
          </ol>
        )}

        {live && (
          <>
            <div className="settings-mcp-row">
              <span className="settings-mcp-row-label">{t('settings.mcp.address')}</span>
              <code className="settings-mcp-value">{status.url}</code>
              <IconButton
                icon={copied === 'address' ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                label={copied === 'address' ? t('settings.mcp.copiedShort') : t('settings.mcp.copyAddress')}
                onClick={() => void copy('address')}
              />
            </div>

            <div className="settings-mcp-connect">
              <div className="settings-mcp-connect-header">
                <span className="settings-mcp-subtitle">{t('settings.mcp.connectTitle')}</span>
                <SegmentedControl<Client>
                  ariaLabel={t('settings.mcp.clientAria')}
                  layout="inline"
                  size="sm"
                  value={client}
                  onChange={(next) => {
                    setClient(next)
                    setCopied(null)
                  }}
                  options={[
                    { value: 'claude', label: 'Claude Code' },
                    { value: 'codex', label: 'Codex' },
                    { value: 'generic', label: t('settings.mcp.genericLabel') },
                  ]}
                />
              </div>
              <p className="settings-mcp-hint">{t(CLIENT_TEXT[client].hint)}</p>
              <div className="settings-mcp-snippet">
                <pre><code>{snippet}</code></pre>
                <Button
                  variant="ghost"
                  className="settings-mcp-snippet-copy"
                  aria-label={t(CLIENT_TEXT[client].copy)}
                  disabled={busy}
                  onClick={() => void copy('snippet')}
                >
                  {copied === 'snippet' ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                  {copied === 'snippet' ? t('settings.mcp.copiedShort') : t('settings.mcp.copy')}
                </Button>
              </div>
              {client === 'claude' && <p className="settings-mcp-hint">{t('settings.mcp.claudeTimeout')}</p>}
              {client === 'generic' && <p className="settings-mcp-hint">{t('settings.mcp.genericTimeout')}</p>}
            </div>

            <div className="settings-mcp-token">
              <div className="settings-mcp-row">
                <span className="settings-mcp-row-label">
                  <LockIcon size={12} />
                  {t('settings.mcp.tokenTitle')}
                </span>
                <code className="settings-mcp-value settings-mcp-value--masked" aria-label={t('settings.mcp.tokenHidden')}>{MASKED_TOKEN}</code>
                <IconButton
                  icon={copied === 'token' ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                  label={copied === 'token' ? t('settings.mcp.copiedShort') : t('settings.mcp.copyToken')}
                  disabled={busy}
                  onClick={() => void copy('token')}
                />
                <IconButton
                  icon={<RefreshIcon size={12} />}
                  label={t('settings.mcp.regenerate')}
                  disabled={busy || confirmingRegenerate}
                  onClick={() => {
                    setRegenerated(false)
                    setConfirmingRegenerate(true)
                  }}
                />
              </div>
              {confirmingRegenerate ? (
                <div className="settings-mcp-confirm" role="group" aria-label={t('settings.mcp.regenerate')}>
                  <p>{t('settings.mcp.regenerateConfirm')}</p>
                  <div className="settings-mcp-confirm-actions">
                    <Button variant="ghost" disabled={busy} onClick={() => setConfirmingRegenerate(false)}>{t('settings.agent.cancel')}</Button>
                    <Button variant="danger" isLoading={busy} disabled={busy} onClick={() => void regenerate()}>{t('settings.mcp.regenerateConfirmAction')}</Button>
                  </div>
                </div>
              ) : regenerated ? (
                <p className="settings-agent-saved" role="status">
                  <CheckIcon size={12} />
                  {t('settings.mcp.regenerated')}
                </p>
              ) : (
                <p className="settings-mcp-hint">{t('settings.mcp.tokenHint')}</p>
              )}
            </div>
          </>
        )}

        <details className="settings-mcp-advanced">
          <summary>{t('settings.mcp.advanced')}</summary>
          <label className="settings-agent-field settings-mcp-port">
            <span>{t('settings.mcp.port')}</span>
            <Input mono inputMode="numeric" value={portText} aria-invalid={port === null} onChange={(event) => setPortText(event.target.value)} />
          </label>
          {port === null ? (
            <p className="settings-mcp-hint" data-tone="error" role="alert">{t('settings.mcp.portInvalid')}</p>
          ) : (
            <p className="settings-mcp-hint">{t('settings.mcp.portHint')}</p>
          )}
        </details>

        <p className="settings-mcp-trust">
          <LockIcon size={12} />
          <span>{t('settings.mcp.trust')}</span>
        </p>

        {error && <InlineAlert>{error}</InlineAlert>}
      </div>
    </section>
  )
}
