import { useEffect, useMemo, useRef, useState } from 'react'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { AlertIcon, LockIcon } from '../../../shared/ui/icons'
import { Modal } from '../../../shared/ui/Modal'
import { SegmentedControl } from '../../../shared/ui/SegmentedControl'
import {
  conflictingNames,
  planBatchScript,
  scriptField,
  topLevelDeclarations,
  type BatchScriptChange,
  type BatchScriptMode,
  type BatchScriptOutcome,
  type BatchScriptTarget,
} from '../batch-scripts'
import { scriptCompletionExtension, type ScriptPhase } from '../script-completions'
import { scriptReservedHighlight } from '../script-highlight'
import { RequestBodyPanel } from './RequestBodyPanel'
import { RequestMethodBadge } from './RequestMethodBadge'
import { VirtualizedList } from './VirtualizedList'
import './script-trust.css'
import './batch-script-modal.css'

interface TargetRow {
  target: BatchScriptTarget
  checked: boolean
  hasScript: boolean
  outcome: BatchScriptOutcome
  /** Names both scripts declare, when they would be joined. */
  conflicts: string[]
}

interface BatchScriptModalProps {
  targets: BatchScriptTarget[]
  /** What was typed before the modal was closed without adding. */
  initialChange: BatchScriptChange
  onChange: (change: BatchScriptChange) => void
  /** Opens the trust review, when one decision unlocks the locked requests. */
  onTrustScripts?: () => void
  /** Resolves to whether the scripts were saved; the modal stays open otherwise. */
  onApply: (requestIds: string[], change: BatchScriptChange) => Promise<boolean>
  onClose: () => void
}

const rowId = (row: TargetRow) => row.target.request.id

/** Writes one script once and adds it to every request of a collection, folder or selection. */
export function BatchScriptModal({ targets, initialChange, onChange, onTrustScripts, onApply, onClose }: BatchScriptModalProps) {
  const { t } = useLanguage()
  const [change, setChange] = useState(initialChange)
  const [excludedIds, setExcludedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [saving, setSaving] = useState(false)
  const editorRef = useRef<HTMLDivElement>(null)
  const { phase, script, mode } = change
  const field = scriptField(phase)

  const update = (patch: Partial<BatchScriptChange>) => {
    const next = { ...change, ...patch }
    setChange(next)
    onChange(next)
  }

  useEffect(() => {
    editorRef.current?.querySelector<HTMLElement>('.cm-content')?.focus()
  }, [])

  const existingNames = useMemo(
    () => new Map(targets.map(({ request }) => [request.id, topLevelDeclarations(request.content[field])])),
    [targets, field],
  )
  const addedNames = useMemo(() => topLevelDeclarations(script), [script])

  const rows = targets.map((target): TargetRow => {
    const existing = target.request.content[field]
    const { outcome } = planBatchScript(existing, { script, mode })
    return {
      target,
      checked: !target.locked && !excludedIds.has(target.request.id),
      hasScript: existing.trim() !== '',
      outcome,
      conflicts: outcome === 'merge' ? conflictingNames(existingNames.get(target.request.id) ?? new Map(), addedNames) : [],
    }
  })
  const available = rows.filter((row) => !row.target.locked)
  const checked = rows.filter((row) => row.checked)
  const affected = checked.filter((row) => row.outcome !== 'unchanged')
  const withScript = checked.filter((row) => row.hasScript).length
  const conflicts = checked.filter((row) => row.conflicts.length > 0).length
  const lockedCount = rows.length - available.length
  const allChecked = available.length > 0 && checked.length === available.length
  const scriptEmpty = script.trim() === ''

  const toggle = (id: string) =>
    setExcludedIds((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const apply = async (requestClose: () => void) => {
    setSaving(true)
    const applied = await onApply(affected.map(rowId), change)
    setSaving(false)
    if (applied) requestClose()
  }

  const submitLabel =
    scriptEmpty || affected.length === 0
      ? t('batchScript.submit')
      : t(affected.length === 1 ? 'batchScript.submitOne' : 'batchScript.submitMany', { count: affected.length })

  /** Why the main button is disabled. */
  const blockedReason = scriptEmpty
    ? t('batchScript.summaryEmpty')
    : checked.length === 0
      ? t('batchScript.summaryNoneSelected')
      : affected.length === 0
        ? t('batchScript.summaryUnchanged')
        : ''

  return (
    <Modal title={t('batchScript.title')} closeAriaLabel={t('common.close')} onClose={onClose} className="ui-modal--form batch-script-modal">
      {(requestClose) => (
        <>
          <p className="ui-modal-description">{t('batchScript.description')}</p>

          {lockedCount > 0 && (
            <div className="rw-scripts-lock" role="status">
              <LockIcon size={14} />
              <span className="rw-scripts-lock-text">
                {t(lockedCount === 1 ? 'batchScript.lockedNoticeOne' : 'batchScript.lockedNoticeMany', { count: lockedCount })}
              </span>
              {onTrustScripts && (
                <Button variant="ghost" onClick={onTrustScripts}>
                  {t('batchScript.reviewTrust')}
                </Button>
              )}
            </div>
          )}

          <div className="batch-script-columns">
            <section className="batch-script-pane">
              <div className="batch-script-pane-header">
                <span className="batch-script-pane-title">{t('batchScript.phaseLabel')}</span>
                <SegmentedControl<ScriptPhase>
                  layout="inline"
                  size="sm"
                  ariaLabel={t('scripts.kindsLabel')}
                  value={phase}
                  onChange={(next) => update({ phase: next })}
                  options={[
                    { value: 'pre', label: t('scripts.preRequest') },
                    { value: 'post', label: t('scripts.postResponse') },
                  ]}
                />
              </div>
              <div
                ref={editorRef}
                className="batch-script-editor"
                onKeyDown={(event) => {
                  // Escape that closed the editor's suggestions or search must not close the modal too.
                  if (event.key === 'Escape' && event.isDefaultPrevented()) event.stopPropagation()
                }}
              >
                {/* The suggestions depend on the phase and are read at mount. */}
                <RequestBodyPanel
                  key={phase}
                  extraExtensions={(getTranslate) => [scriptCompletionExtension(phase, getTranslate), scriptReservedHighlight()]}
                  language="javascript"
                  label={t(phase === 'pre' ? 'scripts.preRequestEditorLabel' : 'scripts.postResponseEditorLabel')}
                  value={script}
                  onChange={(value) => update({ script: value })}
                />
              </div>
            </section>

            <section className="batch-script-pane">
              <label className="batch-script-pane-header batch-script-select-all">
                <Checkbox
                  ref={(input) => {
                    if (input) input.indeterminate = checked.length > 0 && !allChecked
                  }}
                  checked={allChecked}
                  disabled={available.length === 0}
                  aria-label={t('batchScript.selectAllAria')}
                  onChange={() => setExcludedIds(new Set(allChecked ? available.map(rowId) : []))}
                />
                <span className="batch-script-pane-title">{t('batchScript.requestsTitle')}</span>
                <span className="batch-script-count">{t('batchScript.selectedCount', { count: checked.length, total: rows.length })}</span>
              </label>
              <VirtualizedList
                className="batch-script-list"
                ariaLabel={t('batchScript.requestsTitle')}
                items={rows}
                getKey={rowId}
                estimatedRowHeight={44}
                renderItem={(row) => <TargetItem row={row} scriptEmpty={scriptEmpty} onToggle={toggle} />}
              />
            </section>
          </div>

          <div className="batch-script-existing">
            <span className="batch-script-muted">
              {withScript === 0
                ? t('batchScript.noExisting')
                : t(withScript === 1 ? 'batchScript.existingOne' : 'batchScript.existingMany', { count: withScript })}
            </span>
            {withScript > 0 && (
              <SegmentedControl<BatchScriptMode>
                layout="inline"
                size="sm"
                ariaLabel={t('batchScript.modeLabel')}
                value={mode}
                onChange={(next) => update({ mode: next })}
                options={[
                  { value: 'after', label: t('batchScript.modeAfter') },
                  { value: 'before', label: t('batchScript.modeBefore') },
                  { value: 'replace', label: t('batchScript.modeReplace') },
                ]}
              />
            )}
          </div>

          {conflicts > 0 && (
            <p className="batch-script-warning" role="status">
              <AlertIcon size={14} />
              <span>{t(conflicts === 1 ? 'batchScript.conflictOne' : 'batchScript.conflictMany', { count: conflicts })}</span>
            </p>
          )}

          <div className="ui-modal-actions batch-script-actions">
            <span className="batch-script-muted batch-script-blocked-reason">{blockedReason}</span>
            <Button variant="ghost" onClick={requestClose}>
              {t('common.cancel')}
            </Button>
            <Button isLoading={saving} disabled={blockedReason !== ''} onClick={() => void apply(requestClose)}>
              {submitLabel}
            </Button>
          </div>
        </>
      )}
    </Modal>
  )
}

function TargetItem({ row, scriptEmpty, onToggle }: { row: TargetRow; scriptEmpty: boolean; onToggle: (id: string) => void }) {
  const { t } = useLanguage()
  const { request, path, locked } = row.target
  const name = request.name || t('common.unnamed')
  const location = path.map((part) => part || t('common.unnamed')).join(' / ')

  return (
    <label className="batch-script-row" data-disabled={locked || undefined}>
      <Checkbox checked={row.checked} disabled={locked} aria-label={name} onChange={() => onToggle(request.id)} />
      <span className="batch-script-row-text">
        <span className="batch-script-row-line batch-script-row-main">
          <RequestMethodBadge protocol={request.protocol} method={request.content.method} />
          <span className="batch-script-row-name" title={name}>
            {name}
          </span>
        </span>
        <span className="batch-script-row-line">
          <span className="batch-script-row-path" title={location}>
            {location}
          </span>
          <TargetStatus row={row} scriptEmpty={scriptEmpty} />
        </span>
      </span>
    </label>
  )
}

function TargetStatus({ row, scriptEmpty }: { row: TargetRow; scriptEmpty: boolean }) {
  const { t } = useLanguage()
  if (row.target.locked) {
    return (
      <span className="batch-script-status" data-tone="warning">
        <LockIcon size={11} />
        {t('batchScript.statusLocked')}
      </span>
    )
  }
  if (!row.hasScript) return null
  if (row.checked && row.conflicts.length > 0) {
    const text = t('batchScript.statusConflict', { names: row.conflicts.join(', ') })
    return (
      <span className="batch-script-status" data-tone="warning" title={text}>
        <AlertIcon size={11} />
        <span className="batch-script-status-text">{text}</span>
      </span>
    )
  }
  if (row.checked && row.outcome === 'replace') {
    return (
      <span className="batch-script-status" data-tone="warning">
        {t('batchScript.statusReplaced')}
      </span>
    )
  }
  const unchanged = row.checked && !scriptEmpty && row.outcome === 'unchanged'
  return <span className="batch-script-status">{t(unchanged ? 'batchScript.statusUnchanged' : 'batchScript.statusHasScript')}</span>
}
