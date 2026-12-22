import { useEffect, useState } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { ScriptsSkipReason } from '../../../bindings/script-trust'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Button } from '../../../shared/ui/Button'
import { LockIcon } from '../../../shared/ui/icons'
import { Tabs } from '../../../shared/ui/Tabs'
import type { InheritedScriptSource } from '../collection-tree'
import type { ExecutionState } from '../request-workbench.types'
import { scriptCompletionExtension } from '../script-completions'
import { scriptReservedHighlight } from '../script-highlight'
import { RequestBodyPanel } from './RequestBodyPanel'
import { registerEditorRevealer } from '../editor-bridge'
import './script-trust.css'

/** The scripts of this request do not run until someone trusts them (spec 0162). */
export interface ScriptsLock {
  reason: ScriptsSkipReason
  onTrust: () => void
}

const READ_ONLY = [EditorState.readOnly.of(true), EditorView.editable.of(false)]

type ScriptKind = 'pre' | 'post'

interface ScriptsPanelProps {
  preRequestScript: string
  postResponseScript: string
  onPreRequestScriptChange: (value: string) => void
  onPostResponseScriptChange: (value: string) => void
  execution: ExecutionState
  /** Identifies the document tab. Changing it recreates the editors with their
   * own undo histories and preserves the selected script phase. */
  editorKey?: string
  /** Exposes both editors to the agent (ADR 0064); only the workbench sets it. */
  agentEditors?: boolean
  /** Prefix of the tab ids, when another scripts panel can be on screen. */
  idPrefix?: string
  /** Collections and folders whose scripts run too (ADR 0085). */
  inherited?: InheritedScriptSource[]
  onOpenInherited?: (nodeId: string) => void
  /** Scripts that do not run: the editors become read-only and say why. */
  lock?: ScriptsLock | null
}

/** Script error from the last run. Script logs go to the app console. */
function lastRunError(execution: ExecutionState): string | null {
  if (execution.status === 'success') return 'scriptError' in execution.result ? (execution.result.scriptError?.message ?? null) : null
  if (execution.status === 'error' && execution.error.kind === 'script') return execution.error.message
  return null
}

/**
 * The Scripts tab has one JavaScript editor for each script phase (spec 0054).
 * Switching phases remounts the editor to restore that phase's undo history.
 */
export function ScriptsPanel({
  preRequestScript,
  postResponseScript,
  onPreRequestScriptChange,
  onPostResponseScriptChange,
  execution,
  editorKey = '',
  agentEditors = false,
  idPrefix = 'script-',
  inherited = [],
  onOpenInherited,
  lock = null,
}: ScriptsPanelProps) {
  const { t } = useLanguage()
  const [active, setActive] = useState<ScriptKind>('pre')
  useEffect(() => {
    if (!agentEditors) return
    const unregisterPre = registerEditorRevealer('preRequestScript', () => setActive('pre'))
    const unregisterPost = registerEditorRevealer('postResponseScript', () => setActive('post'))
    return () => {
      unregisterPre()
      unregisterPost()
    }
  }, [agentEditors])
  const error = lastRunError(execution)

  const sources = inherited.filter((source) => (active === 'pre' ? source.preRequest : source.postResponse))

  const tabs: { id: ScriptKind; label: string; badge?: number }[] = [
    { id: 'pre', label: t('scripts.preRequest') },
    { id: 'post', label: t('scripts.postResponse') },
  ]

  // Editors read their extensions at mount: the lock is part of their key.
  const lockKey = lock ? '\nlocked' : ''
  const lockExtensions = lock ? READ_ONLY : []
  const agentSlots = agentEditors && !lock

  return (
    <div className="rw-panel rw-scripts-panel">
      {lock && (
        <div className="rw-scripts-lock" role="status">
          <LockIcon size={14} />
          <span className="rw-scripts-lock-text">
            {t(lock.reason === 'workspace' ? 'scriptTrust.lockedByWorkspace' : 'scriptTrust.lockedByCollection')}
          </span>
          <Button size="sm" variant="ghost" onClick={lock.onTrust}>
            {t(lock.reason === 'workspace' ? 'scriptTrust.trustWorkspace' : 'scriptTrust.trustCollection')}
          </Button>
        </div>
      )}
      <Tabs tabs={tabs} activeTab={active} onChange={setActive} ariaLabel={t('scripts.kindsLabel')} idPrefix={idPrefix} variant="compact" />
      {sources.length > 0 && (
        <p className="rw-scripts-inherited">
          {t('scripts.inheritedFrom')}{' '}
          {sources.map((source, index) => (
            <span key={source.id}>
              {index > 0 && ', '}
              <button type="button" aria-label={t('scripts.openInherited', { name: source.name })} onClick={() => onOpenInherited?.(source.id)}>
                {source.name}
              </button>
            </span>
          ))}
        </p>
      )}
      <div key={active} id={`tabpanel-${idPrefix}${active}`} role="tabpanel" aria-labelledby={`tab-${idPrefix}${active}`} className="rw-scripts-editor ui-tabpanel-motion">
        {active === 'pre' ? (
          <RequestBodyPanel
            key={`${editorKey}\npre${lockKey}`}
            historyKey={editorKey ? `${editorKey}\npre` : undefined}
            extraExtensions={(getTranslate) => [scriptCompletionExtension('pre', getTranslate), scriptReservedHighlight(), ...lockExtensions]}
            language="javascript"
            label={t('scripts.preRequestEditorLabel')}
            value={preRequestScript}
            onChange={onPreRequestScriptChange}
            agentSlot={agentSlots ? 'preRequestScript' : undefined}
          />
        ) : (
          <RequestBodyPanel
            key={`${editorKey}\npost${lockKey}`}
            historyKey={editorKey ? `${editorKey}\npost` : undefined}
            extraExtensions={(getTranslate) => [scriptCompletionExtension('post', getTranslate), scriptReservedHighlight(), ...lockExtensions]}
            language="javascript"
            label={t('scripts.postResponseEditorLabel')}
            value={postResponseScript}
            onChange={onPostResponseScriptChange}
            agentSlot={agentSlots ? 'postResponseScript' : undefined}
          />
        )}
      </div>
      {error && (
        <div className="rw-script-output" role="alert">
          <p className="rw-script-output-error">{t('scripts.error', { message: error })}</p>
        </div>
      )}
    </div>
  )
}
