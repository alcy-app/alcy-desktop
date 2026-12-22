import { useId, useMemo, useState, type ReactNode } from 'react'
import { useLanguage } from '../../shared/i18n/use-language'
import { normalizeSearch } from '../../shared/search-text'
import { Button } from '../../shared/ui/Button'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Input } from '../../shared/ui/Input'
import { CheckIcon, ClockIcon, ImageIcon, LockIcon, RefreshIcon, SearchIcon, SparkleIcon, TrashIcon } from '../../shared/ui/icons'
import { SegmentedControl } from '../../shared/ui/SegmentedControl'
import { parseInline } from '../notifications/markdown'
import { useMarkdownRenderer } from '../notifications/use-markdown-renderer'
import type { ReleaseHighlight } from './release-highlights'
import { CHANGE_KINDS, type ChangeKind, type ReleaseEntry, type ReleaseLine } from './release-notes'

/** Small changes listed before "Show more". */
const COLLAPSED_COUNT = 6

const KIND_ICONS: Record<ChangeKind, ReactNode> = {
  added: <SparkleIcon size={14} />,
  changed: <RefreshIcon size={14} />,
  deprecated: <ClockIcon size={14} />,
  removed: <TrashIcon size={14} />,
  fixed: <CheckIcon size={14} />,
  security: <LockIcon size={14} />,
}

type KindFilter = ChangeKind | 'all'

interface ReleaseChangesProps {
  line: ReleaseLine
  highlights: ReleaseHighlight[]
  onShowHighlight: (id: string) => void
}

function countEntries(sections: { entries: ReleaseEntry[] }[]) {
  return sections.reduce((sum, { entries }) => sum + entries.length, 0)
}

/** Every change of a version, by kind, with a filter and a search. */
export function ReleaseChanges({ line, highlights, onShowHighlight }: ReleaseChangesProps) {
  const { language, t } = useLanguage()
  const id = useId()
  const [filter, setFilter] = useState<KindFilter>('all')
  const [query, setQuery] = useState('')
  const narrowed = filter !== 'all' || query.trim() !== ''

  const allSections = line.releases.flatMap(({ sections }) => sections)
  const kinds = CHANGE_KINDS.map((kind) => ({ kind, count: countEntries(allSections.filter((section) => section.kind === kind)) })).filter(({ count }) => count > 0)

  const releases = useMemo(() => {
    const wanted = normalizeSearch(query)
    return line.releases
      .map(({ version, sections }) => ({
        version,
        sections: CHANGE_KINDS.filter((kind) => filter === 'all' || filter === kind)
          .map((kind) => ({
            kind,
            entries: sections
              .filter((section) => section.kind === kind)
              .flatMap(({ entries }) => entries)
              .filter(({ title, text }) => normalizeSearch(`${title ?? ''} ${text}`).includes(wanted)),
          }))
          .filter(({ entries }) => entries.length > 0),
      }))
      .filter(({ sections }) => sections.length > 0)
  }, [line, filter, query])

  return (
    <section className="release-changes" aria-labelledby={`${id}-heading`}>
      <div className="release-toolbar">
        <h2 id={`${id}-heading`} className="release-heading">{t('releaseNotes.changes')}</h2>
        <div className="release-search">
          <SearchIcon size={13} aria-hidden="true" />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('releaseNotes.search')}
            aria-label={t('releaseNotes.search')}
          />
        </div>
        <SegmentedControl<KindFilter>
          layout="inline"
          className="release-filter"
          ariaLabel={t('releaseNotes.filterLabel')}
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('releaseNotes.filterAll'), trailing: <span className="release-count">{countEntries(allSections)}</span> },
            ...kinds.map(({ kind, count }) => ({
              value: kind,
              label: t(`releaseNotes.kind.${kind}`),
              trailing: <span className="release-count">{count}</span>,
            })),
          ]}
        />
      </div>
      {language !== 'pt-BR' && <p className="release-language-note">{t('releaseNotes.portugueseOnly')}</p>}
      <p className="rw-visually-hidden" role="status">
        {narrowed && t('releaseNotes.shown', { count: countEntries(releases.flatMap(({ sections }) => sections)) })}
      </p>

      {releases.length === 0 ? (
        <EmptyState
          icon={<SearchIcon size={20} />}
          title={t('releaseNotes.noResults')}
          action={
            <Button
              variant="ghost"
              onClick={() => {
                setQuery('')
                setFilter('all')
              }}
            >
              {t('releaseNotes.clearFilters')}
            </Button>
          }
        />
      ) : (
        releases.map(({ version, sections }) => (
          <div key={version} className="release-group">
            {/* Tells the patches of one minor apart. */}
            {line.releases.length > 1 && <h3 className="release-patch">{version}</h3>}
            {sections.map(({ kind, entries }) => (
              <ChangeSection key={kind} kind={kind} entries={entries} expandAll={narrowed} highlights={highlights} onShowHighlight={onShowHighlight} />
            ))}
          </div>
        ))
      )}
    </section>
  )
}

interface ChangeSectionProps {
  kind: ChangeKind
  entries: ReleaseEntry[]
  /** Nothing stays behind "Show more" while the person is looking for something. */
  expandAll: boolean
  highlights: ReleaseHighlight[]
  onShowHighlight: (id: string) => void
}

function ChangeSection({ kind, entries, expandAll, highlights, onShowHighlight }: ChangeSectionProps) {
  const { language, t } = useLanguage()
  const { renderInlines } = useMarkdownRenderer({})
  const [expanded, setExpanded] = useState(false)
  // Entries under the same name (such as "Git") are one feature told in parts.
  const features = useMemo(() => {
    const byName = new Map<string, string[]>()
    for (const { title, text } of entries) if (title !== null) byName.set(title, [...(byName.get(title) ?? []), text])
    return [...byName]
  }, [entries])
  const small = entries.filter(({ title }) => title === null)
  // One more than the limit is shown right away: a button for a single item only gets in the way.
  const collapsible = !expandAll && small.length > COLLAPSED_COUNT + 1
  const visible = collapsible && !expanded ? small.slice(0, COLLAPSED_COUNT) : small

  return (
    <section className="release-section" data-kind={kind}>
      <h3 className="release-section-title">
        <span className="release-section-icon" aria-hidden="true">{KIND_ICONS[kind]}</span>
        {t(`releaseNotes.kind.${kind}`)}
        <span className="release-count">{entries.length}</span>
      </h3>
      {features.length > 0 && (
        <ul className="release-features" lang="pt-BR">
          {features.map(([name, texts]) => {
            const highlight = highlights.find(({ entry }) => entry === name)
            return (
              <li key={name} className={texts.length > 1 ? 'release-feature release-feature--parts' : 'release-feature'}>
                <h4 className="release-feature-name">{name}</h4>
                {texts.length === 1 ? (
                  <p>{renderInlines(parseInline(texts[0]))}</p>
                ) : (
                  <ul className="release-feature-parts">
                    {texts.map((text) => (
                      <li key={text}>{renderInlines(parseInline(text))}</li>
                    ))}
                  </ul>
                )}
                {highlight && (
                  <button type="button" className="release-feature-demo" lang={language} onClick={() => onShowHighlight(highlight.id)}>
                    <ImageIcon size={12} aria-hidden="true" />
                    {t('releaseNotes.viewDemo')}
                    <span className="rw-visually-hidden">: {highlight.title[language]}</span>
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {small.length > 0 && (
        <ul className="release-list" lang="pt-BR">
          {visible.map(({ text }) => (
            <li key={text}>{renderInlines(parseInline(text))}</li>
          ))}
        </ul>
      )}
      {collapsible && (
        <Button variant="ghost" className="release-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? t('releaseNotes.showLess') : t('releaseNotes.showMore', { count: small.length - COLLAPSED_COUNT })}
        </Button>
      )}
    </section>
  )
}
