import { useEffect, useId, useState } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { getPreparedImportScript, type ImportScriptCodeDto, type ImportScriptDto, type PreparedImportDto } from '../../../bindings/prepared-import'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Badge } from '../../../shared/ui/Badge'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { InlineAlert } from '../../../shared/ui/InlineAlert'
import { LoadingBar } from '../../../shared/ui/LoadingBar'
import { LockIcon } from '../../../shared/ui/icons'
import { SCRIPT_NOTE_KEYS, SCRIPT_OWNER_KEYS, SCRIPT_PHASE_KEYS, SCRIPT_STATUS_KEYS } from '../import-review'
import { RequestBodyPanel } from './RequestBodyPanel'
import { VirtualizedList } from './VirtualizedList'

const READ_ONLY = [EditorState.readOnly.of(true), EditorView.editable.of(false)]
const STATUS_TONES = { converted: 'success', compatible: 'info', needsReview: 'warning' } as const

interface ImportScriptsReviewProps {
  summary: PreparedImportDto
  trustScripts: boolean
  /** The workspace is trusted, so the imported scripts can be trusted here too. */
  scriptsCanBeTrusted: boolean
  onTrustChange: (trust: boolean) => void
}

const scriptKey = (script: ImportScriptDto) => String(script.index)

/** The scripts of an import: how each one was converted, next to what it was. */
export function ImportScriptsReview({ summary, trustScripts, scriptsCanBeTrusted, onTrustChange }: ImportScriptsReviewProps) {
  const { t } = useLanguage()
  const { converted, compatible, needsReview, network } = summary.scriptSummary
  const [onlyReview, setOnlyReview] = useState(false)
  const scripts = onlyReview ? summary.scripts.filter((script) => script.status === 'needsReview') : summary.scripts
  // Starts at what needs attention, when there is any.
  const [selectedIndex, setSelectedIndex] = useState(
    () => (summary.scripts.find((script) => script.status === 'needsReview') ?? summary.scripts[0])?.index ?? null,
  )
  const selected = scripts.find((script) => script.index === selectedIndex) ?? scripts[0] ?? null

  const counts = [
    converted > 0 ? t('collections.importScriptsConverted', { count: converted }) : null,
    compatible > 0 ? t('collections.importScriptsCompatible', { count: compatible }) : null,
    needsReview > 0 ? t('collections.importScriptsNeedReview', { count: needsReview }) : null,
    network > 0 ? t('collections.importScriptsNetwork', { count: network }) : null,
  ].filter((count) => count !== null)

  return (
    <div className="import-scripts">
      <div className="import-scripts-trust">
        <LockIcon size={14} />
        <div>
          {scriptsCanBeTrusted ? (
            <label className="import-review-check">
              <Checkbox checked={trustScripts} onChange={(event) => onTrustChange(event.target.checked)} />
              <span>{t('collections.importTrustScripts')}</span>
            </label>
          ) : (
            <p>{t('scriptTrust.importWorkspaceNotTrusted')}</p>
          )}
          <p className="import-review-hint">{t(network > 0 ? 'collections.importTrustHintNetwork' : 'collections.importTrustHint')}</p>
        </div>
      </div>

      <div className="import-scripts-toolbar">
        <span className="import-review-hint">{counts.join(' · ')}</span>
        {needsReview > 0 && needsReview < summary.scriptCount && (
          <label className="import-review-check">
            <Checkbox checked={onlyReview} onChange={(event) => setOnlyReview(event.target.checked)} />
            <span>{t('collections.importScriptsOnlyReview')}</span>
          </label>
        )}
      </div>

      <VirtualizedList
        items={scripts}
        getKey={scriptKey}
        estimatedRowHeight={32}
        className="import-scripts-list"
        ariaLabel={t('collections.importScriptsListLabel')}
        renderItem={(script) => (
          <button
            type="button"
            className="import-scripts-row"
            aria-current={script.index === selected?.index || undefined}
            onClick={() => setSelectedIndex(script.index)}
          >
            <span className="import-scripts-path" title={script.path}>{script.path}</span>
            <span className="import-scripts-meta">{`${t(SCRIPT_OWNER_KEYS[script.owner])} · ${t(SCRIPT_PHASE_KEYS[script.phase])}`}</span>
            {script.usesNetwork && <Badge tone="info">{t('collections.importScriptNetworkBadge')}</Badge>}
            <Badge tone={STATUS_TONES[script.status]}>{t(SCRIPT_STATUS_KEYS[script.status])}</Badge>
          </button>
        )}
      />
      {summary.scriptCount > summary.scripts.length && (
        <p className="import-review-hint">{t('collections.importScriptsPartial', { shown: summary.scripts.length, total: summary.scriptCount })}</p>
      )}

      {selected && <ScriptComparison key={selected.index} importId={summary.id} script={selected} />}
    </div>
  )
}

type LoadedScript = { status: 'loading' } | { status: 'ready'; code: ImportScriptCodeDto } | { status: 'error'; message: string }

/** Reads one script when it is selected, so an import of any size opens at once. */
function ScriptComparison({ importId, script }: { importId: string; script: ImportScriptDto }) {
  const { t } = useLanguage()
  const [loaded, setLoaded] = useState<LoadedScript>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    void getPreparedImportScript(importId, script.index).then((result) => {
      if (cancelled) return
      setLoaded(result.ok ? { status: 'ready', code: result.value } : { status: 'error', message: result.error.message })
    })
    return () => {
      cancelled = true
    }
  }, [importId, script.index])

  if (loaded.status === 'loading') return <div className="import-scripts-code"><LoadingBar /></div>
  if (loaded.status === 'error') return <InlineAlert>{loaded.message}</InlineAlert>

  const { original, converted, notes, truncated } = loaded.code
  const unchanged = original.trim() === converted.trim()
  return (
    <div className="import-scripts-code">
      {notes.length > 0 && (
        <ul className="import-scripts-notes" aria-label={t('collections.importScriptNotesLabel')}>
          {notes.map((note, index) => (
            <li key={index}>
              <span>{t('collections.importScriptNoteLine', { line: note.line })}</span>
              {t(SCRIPT_NOTE_KEYS[note.kind], { api: note.api })}
            </li>
          ))}
        </ul>
      )}
      <div className={unchanged ? 'import-scripts-panes import-scripts-panes--single' : 'import-scripts-panes'}>
        {!unchanged && <CodePane label={t('collections.importScriptOriginal')} code={original} />}
        <CodePane label={t(unchanged ? 'collections.importScriptUnchanged' : 'collections.importScriptConverted')} code={converted} />
      </div>
      {truncated && <p className="import-review-hint">{t('collections.importScriptTruncated')}</p>}
    </div>
  )
}

function CodePane({ label, code }: { label: string; code: string }) {
  const labelId = useId()
  return (
    <section className="import-scripts-pane" aria-labelledby={labelId}>
      <h4 id={labelId}>{label}</h4>
      <RequestBodyPanel language="javascript" label={label} value={code} onChange={() => {}} extraExtensions={() => READ_ONLY} />
    </section>
  )
}
