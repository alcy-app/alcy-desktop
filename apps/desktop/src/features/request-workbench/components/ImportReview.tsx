import { useId, useState } from 'react'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Badge } from '../../../shared/ui/Badge'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { IconButton } from '../../../shared/ui/IconButton'
import { InlineAlert } from '../../../shared/ui/InlineAlert'
import { Tabs } from '../../../shared/ui/Tabs'
import { AlertIcon, CheckIcon, LockIcon, TrashIcon } from '../../../shared/ui/icons'
import { importFormatLabel, reviewPoints, type ImportFailure, type PreparedImportSelection } from '../import-review'
import { importVariablesValid, variablesWithoutValue, type ExistingEnvironmentTarget } from '../import-variables'
import { ImportNotes } from './ImportNotes'
import { ImportScriptsReview } from './ImportScriptsReview'
import { ImportVariablesReview } from './ImportVariablesReview'
import { VirtualizedList } from './VirtualizedList'
import './import-review.css'

type ReviewTab = 'summary' | 'scripts' | 'variables'

type ReviewEntry = { id: string; item: PreparedImportSelection } | { id: string; failure: ImportFailure }

interface ImportReviewProps {
  items: PreparedImportSelection[]
  failures: ImportFailure[]
  existingEnvironments: ExistingEnvironmentTarget[]
  scriptsCanBeTrusted: boolean
  onChange: (id: string, patch: Partial<Pick<PreparedImportSelection, 'includeDocumentation' | 'variables' | 'trustScripts'>>) => void
  onRemove: (id: string) => void
  onDismissFailure: (id: string) => void
  onBack: () => void
  onImport: () => void
}

const entryKey = (entry: ReviewEntry) => entry.id

function titleOf(item: PreparedImportSelection): string {
  return item.summary.title || item.source
}

/** Everything about to be imported: the items on the left, what each one brings on the right. */
export function ImportReview({
  items,
  failures,
  existingEnvironments,
  scriptsCanBeTrusted,
  onChange,
  onRemove,
  onDismissFailure,
  onBack,
  onImport,
}: ImportReviewProps) {
  const { t } = useLanguage()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<ReviewTab>('summary')
  const entries: ReviewEntry[] = [
    ...items.map((item) => ({ id: item.summary.id, item })),
    ...failures.map((failure) => ({ id: failure.id, failure })),
  ]
  const selected = entries.find((entry) => entry.id === selectedId) ?? entries[0] ?? null
  const invalid = items.filter((item) => !importVariablesValid(item.variables))

  return (
    <div className="import-review">
      <div className={entries.length > 1 ? 'import-review-body' : 'import-review-body import-review-body--single'}>
        {entries.length > 1 && (
          <VirtualizedList
            items={entries}
            getKey={entryKey}
            estimatedRowHeight={46}
            className="import-review-items"
            ariaLabel={t('collections.importItemsLabel')}
            renderItem={(entry) => (
              <ReviewItem entry={entry} selected={entry.id === selected?.id} onSelect={() => setSelectedId(entry.id)} />
            )}
          />
        )}
        {selected && 'failure' in selected ? (
          <section className="import-review-details" aria-label={selected.failure.source}>
            <DetailsHeader title={selected.failure.source} onRemove={() => onDismissFailure(selected.id)} />
            <InlineAlert>{selected.failure.message}</InlineAlert>
            <p className="import-review-hint">{t('collections.importFailureHint')}</p>
          </section>
        ) : (
          selected && (
            <ItemDetails
              key={selected.id}
              item={selected.item}
              activeTab={activeTab}
              onTabChange={setActiveTab}
              existingEnvironments={existingEnvironments}
              scriptsCanBeTrusted={scriptsCanBeTrusted}
              onChange={(patch) => onChange(selected.id, patch)}
              onRemove={() => onRemove(selected.id)}
            />
          )
        )}
      </div>
      <div className="ui-modal-actions import-review-actions">
        {invalid.length > 0 && (
          <span className="import-review-blocked" role="status">
            {t('collections.importInvalidVariables', { name: titleOf(invalid[0]) })}
          </span>
        )}
        <Button variant="ghost" onClick={onBack}>{t('common.back')}</Button>
        <Button disabled={items.length === 0 || invalid.length > 0} onClick={onImport}>
          {items.length > 1 ? t('collections.importActionMany', { count: items.length }) : t('collections.importAction')}
        </Button>
      </div>
    </div>
  )
}

function ReviewItem({ entry, selected, onSelect }: { entry: ReviewEntry; selected: boolean; onSelect: () => void }) {
  const { t } = useLanguage()
  const failed = 'failure' in entry
  const points = failed ? 0 : reviewPoints(entry.item.summary)
  return (
    <button type="button" className="import-review-item" aria-current={selected || undefined} onClick={onSelect}>
      <span className="import-review-item-text">
        <strong title={failed ? entry.failure.source : titleOf(entry.item)}>{failed ? entry.failure.source : titleOf(entry.item)}</strong>
        <small>{failed ? entry.failure.message : `${importFormatLabel(entry.item.summary.format)} · ${entry.item.source}`}</small>
      </span>
      {failed ? (
        <Badge tone="error">{t('collections.importItemFailed')}</Badge>
      ) : !importVariablesValid(entry.item.variables) ? (
        <Badge tone="error">{t('collections.importVariablesNeedsAttention')}</Badge>
      ) : points > 0 ? (
        <Badge tone="warning" aria-label={t('collections.importReviewPoints', { count: points })}>
          <AlertIcon size={11} />
          {points}
        </Badge>
      ) : (
        <span className="import-review-item-ok"><CheckIcon size={13} /></span>
      )}
    </button>
  )
}

function DetailsHeader({ title, subtitle, onRemove }: { title: string; subtitle?: string; onRemove: () => void }) {
  const { t } = useLanguage()
  return (
    <header className="import-review-details-header">
      <div>
        <h3 title={title}>{title}</h3>
        {subtitle && <p className="import-review-hint" title={subtitle}>{subtitle}</p>}
      </div>
      <IconButton icon={<TrashIcon size={14} />} label={t('collections.importRemoveItem')} onClick={onRemove} />
    </header>
  )
}

interface ItemDetailsProps {
  item: PreparedImportSelection
  activeTab: ReviewTab
  onTabChange: (tab: ReviewTab) => void
  existingEnvironments: ExistingEnvironmentTarget[]
  scriptsCanBeTrusted: boolean
  onChange: (patch: Partial<Pick<PreparedImportSelection, 'includeDocumentation' | 'variables' | 'trustScripts'>>) => void
  onRemove: () => void
}

function ItemDetails({ item, activeTab, onTabChange, existingEnvironments, scriptsCanBeTrusted, onChange, onRemove }: ItemDetailsProps) {
  const { t } = useLanguage()
  const fieldId = useId()
  const { summary, variables } = item
  const tabs: { id: ReviewTab; label: string; badge?: number; badgeTone?: 'warning' | 'neutral' }[] = [
    { id: 'summary', label: t('collections.importTabSummary'), badge: reviewPoints(summary), badgeTone: 'warning' },
    ...(summary.scriptCount > 0 ? [{ id: 'scripts' as const, label: t('collections.importTabScripts'), badge: summary.scriptCount, badgeTone: 'neutral' as const }] : []),
    ...(variables.rows.length > 0 ? [{ id: 'variables' as const, label: t('collections.importTabVariables'), badge: variables.rows.length, badgeTone: 'neutral' as const }] : []),
  ]
  // The tab stays while moving between items, when the next one has it too.
  const tab = tabs.some((candidate) => candidate.id === activeTab) ? activeTab : 'summary'

  return (
    <section className="import-review-details" aria-label={titleOf(item)}>
      <DetailsHeader title={titleOf(item)} subtitle={`${importFormatLabel(summary.format)} · ${item.source}`} onRemove={onRemove} />
      <Tabs<ReviewTab> ariaLabel={t('collections.importReviewTitle')} idPrefix={`${fieldId}-`} activeTab={tab} onChange={onTabChange} tabs={tabs} />
      <div
        id={`tabpanel-${fieldId}-${tab}`}
        role="tabpanel"
        aria-labelledby={`tab-${fieldId}-${tab}`}
        className={tab === 'summary' ? 'import-review-panel import-review-panel--scroll' : 'import-review-panel'}
      >
        {tab === 'summary' && <ImportSummary item={item} onDocumentationChange={(includeDocumentation) => onChange({ includeDocumentation })} />}
        {tab === 'scripts' && (
          <ImportScriptsReview
            summary={summary}
            trustScripts={item.trustScripts}
            scriptsCanBeTrusted={scriptsCanBeTrusted}
            onTrustChange={(trustScripts) => onChange({ trustScripts })}
          />
        )}
        {tab === 'variables' && (
          <ImportVariablesReview
            state={variables}
            environmentNames={summary.environmentNames}
            collectionNames={summary.collectionNames}
            existingEnvironments={existingEnvironments}
            hasScripts={summary.scriptCount > 0}
            onChange={(next) => onChange({ variables: next })}
          />
        )}
      </div>
    </section>
  )
}

function ImportSummary({ item, onDocumentationChange }: { item: PreparedImportSelection; onDocumentationChange: (include: boolean) => void }) {
  const { t } = useLanguage()
  const { summary } = item
  const withoutValue = variablesWithoutValue(item.variables)
  const facts = [
    { label: t('collections.importFactCollections'), value: summary.collectionCount },
    { label: t('collections.importFactFolders'), value: summary.folderCount },
    { label: t('collections.importFactRequests'), value: summary.requestCount },
    { label: t('collections.importFactEnvironments'), value: summary.environmentCount },
    { label: t('collections.importTabScripts'), value: summary.scriptCount },
  ]
  return (
    <>
      <dl className="import-review-facts">
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
      {summary.supportsDocumentation && (
        <label className="import-review-check">
          <Checkbox checked={item.includeDocumentation} onChange={(event) => onDocumentationChange(event.target.checked)} />
          <span>{t('collections.importDocumentation')}</span>
        </label>
      )}
      {summary.outsideFileCount > 0 && (
        <p className="import-review-notice">
          <LockIcon size={13} />
          <span>{t('collections.importOutsideFiles', { count: summary.outsideFileCount })}</span>
        </p>
      )}
      {withoutValue > 0 && (
        <p className="import-review-notice">
          <AlertIcon size={13} />
          <span>{t(withoutValue === 1 ? 'collections.importVariablesWithoutValueOne' : 'collections.importVariablesWithoutValueMany', { count: withoutValue })}</span>
        </p>
      )}
      <ImportNotes summary={summary} />
    </>
  )
}
