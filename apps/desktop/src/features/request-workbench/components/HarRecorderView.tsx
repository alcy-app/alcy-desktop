import { useMemo, useState } from 'react'
import type { InterruptedHarSession } from '../../../bindings/har-session'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Badge } from '../../../shared/ui/Badge'
import { Button } from '../../../shared/ui/Button'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { IconButton } from '../../../shared/ui/IconButton'
import { Input } from '../../../shared/ui/Input'
import { EyeIcon, ImportIcon, LockIcon, RecordIcon, SaveIcon, SearchIcon, Spinner, TrashIcon } from '../../../shared/ui/icons'
import { Tabs } from '../../../shared/ui/Tabs'
import { matchesFilter, parseFilter } from '../entry-filter'
import { FILE_DROP_TARGET_ATTRIBUTE } from '../file-drop-target'
import type { ConsoleEntry } from '../use-console-state'
import { responseSizeBytes, timingSegments, waterfallParts, waterfallRange, type TimingPhase, type WaterfallRange } from '../har-timing'
import { formatSize } from '../response-summary'
import { HAR_RECORDER_DROP_TARGET, useHarFileDrop } from '../use-har-file-drop'
import { MAX_RECORDER_ENTRIES } from '../recorder-entries'
import { CookiesList } from './CookiesList'
import { ERROR_LABEL_KEY, entryLevel, timeColumnStyle } from './console-entry-presentation'
import { RawExchangeView } from './RawExchangeView'
import { ResponseBody } from './ResponseBody'
import { ResponseHeadersList } from './ResponseHeadersList'
import { ResponseNetworkInfo } from './ResponseNetworkInfo'
import { VirtualizedList } from './VirtualizedList'

/** A recorder entry; `importedFrom` names the `.har` it was opened from. */
type RecordedEntry = ConsoleEntry & { importedFrom?: string }

export interface HarRecorderControls {
  recording: boolean
  exporting: boolean
  /** A `.har` is being opened in the panel. */
  importing: boolean
  /** Whether the view and the `.har` hide sensitive data (preference in Settings → Security). */
  redactingSensitive: boolean
  entries: RecordedEntry[]
  onStart: () => void
  onStop: () => void
  onClear: () => void
  onRemove: (id: string) => void
  onSave: () => void
  /** Opens a `.har` chosen in the system dialog, only in this panel. */
  onImport: () => void
  /** Opens `.har` files dropped on the panel. */
  onImportPaths: (paths: string[]) => void
  /** Recording left behind by an unexpected close, waiting for a decision. */
  interrupted: InterruptedHarSession | null
  restoring: boolean
  onRestoreInterrupted: () => void
  onDiscardInterrupted: () => void
}

interface HarRecorderViewProps {
  recorder: HarRecorderControls
}

type InspectorTab = 'summary' | 'timing' | 'request' | 'response' | 'raw'

const INSPECTOR_TABS: InspectorTab[] = ['summary', 'timing', 'request', 'response', 'raw']
const entryKey = (entry: RecordedEntry) => entry.id

function formatMs(ms: number) {
  return `${ms < 10 && !Number.isInteger(ms) ? ms.toFixed(1) : Math.round(ms)} ms`
}

export function HarRecorderView({ recorder }: HarRecorderViewProps) {
  const { t, language } = useLanguage()
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const filter = useMemo(() => parseFilter(query), [query])
  const visibleEntries = useMemo(
    () => (query.trim() === '' ? recorder.entries : recorder.entries.filter((entry) => matchesFilter(entry, filter))),
    [filter, query, recorder.entries],
  )
  const selectedEntry = recorder.entries.find((entry) => entry.id === selectedId) ?? null
  const failedCount = useMemo(
    () => recorder.entries.filter((entry) => entryLevel(entry) === 'error').length,
    [recorder.entries],
  )
  const averageDuration = useMemo(() => {
    const durations = recorder.entries.flatMap((entry) => (entry.durationMs === null ? [] : [entry.durationMs]))
    if (durations.length === 0) return null
    return Math.round(durations.reduce((total, duration) => total + duration, 0) / durations.length)
  }, [recorder.entries])
  const state = recorder.recording ? 'recording' : recorder.entries.length > 0 ? 'stopped' : 'ready'
  const timeFormatter = useMemo(
    () => new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    [language],
  )
  const timeColumn = useMemo(() => timeColumnStyle(timeFormatter), [timeFormatter])
  const range = useMemo(() => waterfallRange(visibleEntries), [visibleEntries])
  const dragging = useHarFileDrop(recorder.onImportPaths)
  const importButton = (
    <Button
      variant="ghost"
      size="sm"
      isLoading={recorder.importing}
      onClick={recorder.onImport}
      disabled={recorder.importing}
      title={t('devConsole.recorderImportHint')}
    >
      {!recorder.importing && <ImportIcon size={13} />}
      {t('devConsole.recorderImport')}
    </Button>
  )

  return (
    <section
      className={dragging ? 'har-tool har-tool--dragging' : 'har-tool'}
      aria-label={t('devConsole.recorderPanelLabel')}
      {...{ [FILE_DROP_TARGET_ATTRIBUTE]: HAR_RECORDER_DROP_TARGET }}
    >
      {(dragging || recorder.importing) && (
        <div className="har-drop-zone" role="status" aria-live="polite">
          <div className="har-drop-zone-card">
            {recorder.importing ? <Spinner size={22} /> : <ImportIcon size={22} />}
            <strong>{recorder.importing ? t('devConsole.recorderImporting') : t('devConsole.recorderDropTitle')}</strong>
            {!recorder.importing && <span>{t('devConsole.recorderDropHint')}</span>}
          </div>
        </div>
      )}
      {recorder.interrupted && (
        <InterruptedRecordingAlert
          session={recorder.interrupted}
          restoring={recorder.restoring}
          onRestore={recorder.onRestoreInterrupted}
          onDiscard={recorder.onDiscardInterrupted}
        />
      )}
      <div className="har-command-bar">
        <div className={`har-state har-state--${state}`} role="status">
          <span className="har-state-dot" aria-hidden="true" />
          <span>{t(`devConsole.recorderState.${state}`)}</span>
        </div>
        <Button
          variant={recorder.recording ? 'danger' : 'primary'}
          size="sm"
          onClick={recorder.recording ? recorder.onStop : recorder.onStart}
        >
          <RecordIcon size={13} />
          {recorder.recording ? t('devConsole.recorderStop') : t('devConsole.recorderStart')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          isLoading={recorder.exporting}
          onClick={recorder.onSave}
          disabled={recorder.entries.length === 0 || recorder.exporting}
        >
          {!recorder.exporting && <SaveIcon size={13} />}
          {recorder.exporting ? t('devConsole.recorderExporting') : t('devConsole.recorderSave')}
        </Button>
        {importButton}
        <span className="har-command-separator" aria-hidden="true" />
        <Metric label={t('devConsole.recorderMetricCaptures')} value={recorder.entries.length} />
        <Metric label={t('devConsole.recorderMetricFailures')} value={failedCount} tone={failedCount > 0 ? 'error' : undefined} />
        <Metric
          label={t('devConsole.recorderMetricAverage')}
          value={averageDuration === null ? '—' : `${averageDuration} ms`}
        />
        <span className="har-command-spacer" />
        {recorder.redactingSensitive ? (
          <Badge className="har-redaction-badge">
            <LockIcon size={11} />
            {t('devConsole.recorderRedacted')}
          </Badge>
        ) : (
          <Badge tone="warning" className="har-redaction-badge">
            <EyeIcon size={11} />
            {t('devConsole.recorderRevealed')}
          </Badge>
        )}
        <Button variant="ghost" size="sm" onClick={recorder.onClear} disabled={recorder.entries.length === 0}>
          {t('devConsole.clearButton')}
        </Button>
      </div>

      <div className="har-filter-bar">
        <label className="console-search">
          <SearchIcon size={13} />
          <Input
            type="search"
            mono
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('devConsole.recorderSearchPlaceholder')}
            aria-label={t('devConsole.filterAria')}
          />
        </label>
        <span>{t('devConsole.visibleCount', { visible: visibleEntries.length, total: recorder.entries.length })}</span>
        <span className="har-retention-note">{t('devConsole.recorderRetention', { count: MAX_RECORDER_ENTRIES })}</span>
      </div>

      {recorder.entries.length === 0 ? (
        <EmptyState
          icon={<RecordIcon size={24} />}
          title={recorder.recording ? t('devConsole.recorderEmptyRecording') : t('devConsole.recorderEmptyIdle')}
          description={t('devConsole.recorderEmptyImport')}
          action={importButton}
        />
      ) : (
        <div className="har-workspace">
          <div className="har-table-pane" style={timeColumn}>
            <div className="har-table-header" role="row">
              <span>{t('devConsole.columnTime')}</span>
              <span>{t('devConsole.columnMethod')}</span>
              <span>{t('devConsole.columnUrl')}</span>
              <span>{t('devConsole.columnStatus')}</span>
              <span>{t('devConsole.columnDuration')}</span>
              <span>{t('devConsole.columnWaterfall')}</span>
            </div>
            {visibleEntries.length === 0 ? (
              <EmptyState icon={<SearchIcon size={22} />} title={t('devConsole.filterNoMatch')} />
            ) : (
              <VirtualizedList
                items={visibleEntries}
                getKey={entryKey}
                estimatedRowHeight={36}
                ariaLabel={t('devConsole.recorderTableLabel')}
                className="har-entry-list"
                renderItem={(entry) => {
                  const level = entryLevel(entry)
                  const status =
                    entry.statusCode !== null
                      ? entry.statusCode
                      : entry.errorKind
                        ? t(ERROR_LABEL_KEY[entry.errorKind])
                        : '—'
                  return (
                    <div className={`har-table-row-wrap har-table-row-wrap--${level}`}>
                      <button
                        type="button"
                        className="har-table-row"
                        aria-pressed={entry.id === selectedId}
                        onClick={() => setSelectedId(entry.id)}
                      >
                        <span>{timeFormatter.format(new Date(entry.executedAtMs))}</span>
                        <span className="har-method" data-method={entry.detail?.method.toLowerCase()}>{entry.detail?.method.toUpperCase() ?? 'HTTP'}</span>
                        <span className="har-url" title={entry.endpointUrl}>{entry.endpointUrl}</span>
                        <span className="har-status" title={String(status)}>{status}</span>
                        <span className="har-duration">{entry.durationMs !== null ? `${entry.durationMs} ms` : '—'}</span>
                        <WaterfallBar entry={entry} range={range} />
                      </button>
                      <IconButton
                        icon={<TrashIcon size={12} />}
                        label={t('devConsole.removeAria')}
                        variant="danger"
                        onClick={() => recorder.onRemove(entry.id)}
                      />
                    </div>
                  )
                }}
              />
            )}
          </div>
          <HarInspector key={selectedEntry?.id ?? 'empty'} entry={selectedEntry} />
        </div>
      )}
    </section>
  )
}

interface InterruptedRecordingAlertProps {
  session: InterruptedHarSession
  restoring: boolean
  onRestore: () => void
  onDiscard: () => void
}

function InterruptedRecordingAlert({ session, restoring, onRestore, onDiscard }: InterruptedRecordingAlertProps) {
  const { t, language } = useLanguage()
  const time =
    session.lastRecordedAtMs === null
      ? '—'
      : new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(session.lastRecordedAtMs))
  return (
    <div className="har-interrupted" role="alert">
      <div className="har-interrupted-text">
        <strong>{t('devConsole.recorderInterruptedTitle')}</strong>
        <span>{t('devConsole.recorderInterruptedDescription', { count: session.entries, time })}</span>
      </div>
      <Button variant="ghost" size="sm" onClick={onDiscard} disabled={restoring}>
        {t('devConsole.recorderInterruptedDiscard')}
      </Button>
      <Button variant="primary" size="sm" onClick={onRestore} isLoading={restoring} disabled={restoring}>
        {t('devConsole.recorderInterruptedRestore')}
      </Button>
    </div>
  )
}

function Metric({ label, value, tone }: { label: string; value: string | number; tone?: 'error' }) {
  return (
    <span className={tone ? `har-metric har-metric--${tone}` : 'har-metric'}>
      <span>{label}</span>
      <strong>{value}</strong>
    </span>
  )
}

/** Fiddler-style timeline: where the call sits in the session and how its
 * time splits between connection, waiting for the server and download. */
function WaterfallBar({ entry, range }: { entry: RecordedEntry; range: WaterfallRange | null }) {
  if (!range || entry.durationMs === null) return <span className="har-waterfall" aria-hidden="true" />
  const parts = waterfallParts(entry)
  const total = parts.connection + parts.wait + parts.receive
  const left = ((entry.executedAtMs - range.startMs) / range.spanMs) * 100
  const width = Math.max((entry.durationMs / range.spanMs) * 100, 0.8)
  return (
    <span className="har-waterfall" aria-hidden="true">
      <span className="har-waterfall-bar" style={{ left: `${Math.min(left, 99.2)}%`, width: `${Math.min(width, 100 - Math.min(left, 99.2))}%` }}>
        {total === 0 ? (
          <span className="har-waterfall-part har-waterfall-part--receive" style={{ flexGrow: 1 }} />
        ) : (
          (['connection', 'wait', 'receive'] as const).map((part) =>
            parts[part] > 0 ? (
              <span key={part} className={`har-waterfall-part har-waterfall-part--${part}`} style={{ flexGrow: parts[part] }} />
            ) : null,
          )
        )}
      </span>
    </span>
  )
}

function HarInspector({ entry }: { entry: RecordedEntry | null }) {
  const { t } = useLanguage()
  const [tab, setTab] = useState<InspectorTab>('summary')


  if (!entry) {
    return (
      <aside className="har-inspector har-inspector--empty">
        <EmptyState icon={<RecordIcon size={22} />} title={t('devConsole.recorderSelectEntry')} />
      </aside>
    )
  }

  const detail = entry.detail
  return (
    <aside className="har-inspector" aria-label={t('devConsole.recorderInspectorLabel')}>
      <header className="har-inspector-header">
        <div>
          <span className="har-method" data-method={detail?.method.toLowerCase()}>{detail?.method.toUpperCase() ?? 'HTTP'}</span>
          <strong>{entry.statusCode ?? (entry.errorKind ? t(ERROR_LABEL_KEY[entry.errorKind]) : '—')}</strong>
        </div>
        <p title={entry.endpointUrl}>{entry.endpointUrl}</p>
        {entry.importedFrom && (
          <Badge className="har-imported-badge">
            <ImportIcon size={12} />
            <span className="har-imported-badge-text">{t('devConsole.recorderImportedFrom', { file: entry.importedFrom })}</span>
          </Badge>
        )}
      </header>
      <Tabs
        tabs={INSPECTOR_TABS.map((id) => ({ id, label: t(`devConsole.inspector.${id}`) }))}
        activeTab={tab}
        onChange={setTab}
        ariaLabel={t('devConsole.recorderInspectorTabsLabel')}
        idPrefix="har-inspector-"
        variant="compact"
        className="har-inspector-tabs"
      />
      <div
        key={tab}
        id={`tabpanel-har-inspector-${tab}`}
        role="tabpanel"
        aria-labelledby={`tab-har-inspector-${tab}`}
        className="har-inspector-content ui-tabpanel-motion"
      >
        {tab === 'summary' && <HarSummary entry={entry} />}
        {tab === 'timing' && <HarTiming entry={entry} />}
        {tab === 'request' &&
          (detail ? (
            <div className="har-inspector-stack">
              <h4>{t('devConsole.requestHeadersSectionLabel')}</h4>
              <ResponseHeadersList
                headers={detail.requestHeaders}
                emptyMessageKey="response.noRequestHeaders"
                captionKey="response.requestHeadersCaption"
              />
              <h4>{t('devConsole.requestBodyLabel')}</h4>
              {detail.requestBody ? <pre className="har-request-body">{detail.requestBody}</pre> : <p>{t('devConsole.bodyUnavailable')}</p>}
            </div>
          ) : (
            <p className="rw-status-message">{t('devConsole.noDetail')}</p>
          ))}
        {tab === 'response' &&
          (detail ? (
            <div className="har-inspector-stack">
              <h4>{t('devConsole.responseHeadersSectionLabel')}</h4>
              <ResponseHeadersList headers={detail.responseHeaders} />
              <h4>{t('devConsole.cookiesSectionLabel')}</h4>
              <CookiesList cookies={detail.cookies} />
              <h4>{t('devConsole.responseBodySectionLabel')}</h4>
              {(detail.body.kind === 'windowed' || detail.truncated) && <Badge tone="warning">{t('devConsole.previewOnly')}</Badge>}
              <ResponseBody body={detail.body} bodyEncoding={detail.bodyEncoding} headers={detail.responseHeaders} />
            </div>
          ) : (
            <p className="rw-status-message">{t('devConsole.noDetail')}</p>
          ))}
        {tab === 'raw' &&
          (detail ? (
            <RawExchangeView
              method={detail.method}
              url={entry.endpointUrl}
              requestHeaders={detail.requestHeaders}
              requestBody={detail.requestBody}
              statusCode={entry.statusCode ?? 0}
              responseHeaders={detail.responseHeaders}
              responseBody={detail.body}
            />
          ) : (
            <p className="rw-status-message">{t('devConsole.noDetail')}</p>
          ))}
      </div>
    </aside>
  )
}

const PHASE_LABEL_KEY = {
  blocked: 'devConsole.timing.blocked',
  dns: 'devConsole.timing.dns',
  connect: 'devConsole.timing.connect',
  ssl: 'devConsole.timing.ssl',
  send: 'devConsole.timing.send',
  wait: 'devConsole.timing.wait',
  ttfb: 'devConsole.timing.ttfb',
  receive: 'devConsole.timing.receive',
} as const satisfies Record<TimingPhase, string>

const PHASE_HINT_KEY = {
  blocked: 'devConsole.timing.blockedHint',
  dns: 'devConsole.timing.dnsHint',
  connect: 'devConsole.timing.connectHint',
  ssl: 'devConsole.timing.sslHint',
  send: 'devConsole.timing.sendHint',
  wait: 'devConsole.timing.waitHint',
  ttfb: 'devConsole.timing.ttfbHint',
  receive: 'devConsole.timing.receiveHint',
} as const satisfies Record<TimingPhase, string>

function HarTiming({ entry }: { entry: RecordedEntry }) {
  const { t } = useLanguage()
  const segments = timingSegments(entry)
  if (segments.length === 0) return <p className="rw-status-message">{t('devConsole.noDetail')}</p>
  const total = Math.max(
    entry.durationMs ?? 0,
    ...segments.map((segment) => segment.startMs + segment.durationMs),
    1,
  )
  return (
    <div className="har-inspector-stack">
      <ol className="har-timing" aria-label={t('devConsole.timing.label')}>
        {segments.map((segment) => (
          <li key={segment.phase} className="har-timing-row">
            <span className="har-timing-label">
              <strong>{t(PHASE_LABEL_KEY[segment.phase])}</strong>
              <small>{t(PHASE_HINT_KEY[segment.phase])}</small>
            </span>
            <span className="har-timing-track" aria-hidden="true">
              <span
                className={`har-timing-bar har-timing-bar--${segment.phase}`}
                style={{
                  left: `${(segment.startMs / total) * 100}%`,
                  width: `${Math.max((segment.durationMs / total) * 100, 0.6)}%`,
                }}
              />
            </span>
            <span className="har-timing-value">{formatMs(segment.durationMs)}</span>
          </li>
        ))}
        <li className="har-timing-row har-timing-row--total">
          <span className="har-timing-label">
            <strong>{t('devConsole.timing.total')}</strong>
          </span>
          <span />
          <span className="har-timing-value">{formatMs(entry.durationMs ?? total)}</span>
        </li>
      </ol>
      {!entry.detail?.timings && <p className="har-timing-note">{t('devConsole.timing.recordedNote')}</p>}
    </div>
  )
}

function HarSummary({ entry }: { entry: RecordedEntry }) {
  const { t } = useLanguage()
  const detail = entry.detail
  const contentType = detail?.responseHeaders.find((header) => header.name.toLowerCase() === 'content-type')?.value
  const size = responseSizeBytes(entry)
  const status = entry.statusCode ?? entry.errorKind ?? '—'
  return (
    <div className="har-inspector-stack">
      <dl className="har-summary-grid">
        <div>
          <dt>{t('devConsole.columnStatus')}</dt>
          <dd title={detail?.statusText || undefined}>{detail?.statusText ? `${status} ${detail.statusText}` : status}</dd>
        </div>
        <div><dt>{t('devConsole.columnDuration')}</dt><dd>{entry.durationMs !== null ? `${entry.durationMs} ms` : '—'}</dd></div>
        <div><dt>{t('devConsole.columnMethod')}</dt><dd>{detail?.method.toUpperCase() ?? '—'}</dd></div>
        <div><dt>{t('devConsole.httpVersionLabel')}</dt><dd>{detail?.connection.httpVersion || '—'}</dd></div>
        <div>
          <dt>{t('devConsole.contentTypeLabel')}</dt>
          <dd title={contentType}>{contentType?.split(';')[0] || '—'}</dd>
        </div>
        <div><dt>{t('devConsole.sizeLabel')}</dt><dd>{size === null ? '—' : formatSize(size)}</dd></div>
        {entry.importedFrom && (
          <>
            <div><dt>{t('devConsole.serverAddressLabel')}</dt><dd>{detail?.connection.remoteAddress ?? '—'}</dd></div>
            <div><dt>{t('devConsole.sourceLabel')}</dt><dd title={entry.importedFrom}>{entry.importedFrom}</dd></div>
          </>
        )}
      </dl>
      {detail && !entry.importedFrom && (
        <ResponseNetworkInfo
          connection={detail.connection}
          waitingMs={detail.waitingMs}
          durationMs={detail.durationMs}
          finalUrl={detail.finalUrl}
        />
      )}
      {!detail && <p className="rw-status-message">{t('devConsole.noDetail')}</p>}
    </div>
  )
}
