import { useCallback, useMemo, useState, type FormEvent } from 'react'
import { useLanguage } from '../../shared/i18n/use-language'
import { Button } from '../../shared/ui/Button'
import { Checkbox } from '../../shared/ui/Checkbox'
import { EmptyState } from '../../shared/ui/EmptyState'
import { Input } from '../../shared/ui/Input'
import { Select } from '../../shared/ui/Select'
import { Tabs } from '../../shared/ui/Tabs'
import { ChevronDownIcon, ChevronRightIcon, SearchIcon } from '../../shared/ui/icons'
import type { EditorSearchOptions } from '../request-workbench/editor-search'
import { ExampleBadge, RequestMethodBadge } from '../request-workbench/components/RequestMethodBadge'
import { VirtualizedList } from '../request-workbench/components/VirtualizedList'
import { matchSnippets } from './match-snippets'
import {
  FIELD_KINDS,
  SEARCH_SCOPES,
  countMatches,
  filterByKind,
  queryProblem,
  searchWorkspace,
  type EntityRef,
  type EntityResult,
  type FieldKind,
  type FieldResult,
  type Replacement,
  type SearchScope,
  type SearchTarget,
  type WorkspaceSearchOutcome,
  type WorkspaceSearchSource,
} from './workspace-search'
import './find-replace.css'

interface NamedItem {
  id: string
  name: string
}

interface FindReplacePanelProps {
  /** Current workspace data, read when a search runs. */
  readSource: () => WorkspaceSearchSource
  /** Changes once a replacement has been applied; the last search then runs again. */
  revision: number
  collections: readonly NamedItem[]
  environments: readonly NamedItem[]
  onReplace: (fieldKeys: string[], change: Replacement) => Promise<number | null>
  onOpen: (ref: EntityRef) => void
}

interface SearchRun {
  query: string
  options: EditorSearchOptions
  target: SearchTarget
  outcome: WorkspaceSearchOutcome
}

type ResultRow = { kind: 'group'; key: string; name: string; count: number } | { kind: 'entity'; key: string; entity: EntityResult }

/** Checkbox that also shows a partial selection. */
function TriStateCheckbox({ checked, partial, ...rest }: { checked: boolean; partial: boolean; onChange: () => void; 'aria-label'?: string; disabled?: boolean }) {
  const ref = useCallback(
    (element: HTMLInputElement | null) => {
      if (element) element.indeterminate = partial && !checked
    },
    [partial, checked],
  )
  return <Checkbox ref={ref} checked={checked} {...rest} />
}

function toggled(set: ReadonlySet<string>, ids: readonly string[], on: boolean): Set<string> {
  const next = new Set(set)
  for (const id of ids) {
    if (on) next.add(id)
    else next.delete(id)
  }
  return next
}

function rowsOf(scope: SearchScope, entities: EntityResult[]): ResultRow[] {
  if (scope !== 'collections') return entities.map((entity) => ({ kind: 'entity', key: entity.key, entity }))
  const rows: ResultRow[] = []
  let groupIndex = -1
  for (const entity of entities) {
    const group = entity.group
    const last = rows[groupIndex]
    if (group && (!last || last.kind !== 'group' || last.key !== `group:${group.id}`)) {
      groupIndex = rows.length
      rows.push({ kind: 'group', key: `group:${group.id}`, name: group.name, count: 0 })
    }
    const header = rows[groupIndex]
    if (header?.kind === 'group') rows[groupIndex] = { ...header, count: header.count + 1 }
    rows.push({ kind: 'entity', key: entity.key, entity })
  }
  return rows
}

/** Workspace find and replace (spec 0167), shown as a bottom panel tab. */
export function FindReplacePanel({ readSource, revision, collections, environments, onReplace, onOpen }: FindReplacePanelProps) {
  const { t } = useLanguage()
  const [query, setQuery] = useState('')
  const [matchCase, setMatchCase] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const [regularExpression, setRegularExpression] = useState(false)
  const [where, setWhere] = useState<'everything' | 'chosen'>('everything')
  const [chosenCollections, setChosenCollections] = useState<Set<string>>(() => new Set())
  const [chosenEnvironments, setChosenEnvironments] = useState<Set<string>>(() => new Set())
  const [chosenTabs, setChosenTabs] = useState(false)
  const [expanded, setExpanded] = useState<{ collections: boolean; environments: boolean }>({ collections: false, environments: false })
  const [replacement, setReplacement] = useState('')
  const [run, setRun] = useState<SearchRun | null>(null)
  const [scope, setScope] = useState<SearchScope>('tabs')
  const [kindFilter, setKindFilter] = useState<FieldKind | 'all'>('all')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [replacing, setReplacing] = useState(false)
  const [seenRevision, setSeenRevision] = useState(revision)

  const execute = useCallback(
    (search: Omit<SearchRun, 'outcome'>, keepScope: boolean) => {
      const outcome = searchWorkspace(readSource(), search.query, search.options, search.target)
      setRun({ ...search, outcome })
      setSelected(new Set())
      if (outcome.ok && !keepScope) {
        setScope((current) => (outcome.results[current].length > 0 ? current : (SEARCH_SCOPES.find((candidate) => outcome.results[candidate].length > 0) ?? current)))
      }
    },
    [readSource],
  )

  // The replaced data arrives with the new revision: search it again during this render.
  if (seenRevision !== revision) {
    setSeenRevision(revision)
    if (run) execute(run, true)
  }

  const handleFind = (event?: FormEvent) => {
    event?.preventDefault()
    const target: SearchTarget =
      where === 'everything'
        ? { kind: 'everything' }
        : { kind: 'chosen', collectionIds: new Set(chosenCollections), environmentIds: new Set(chosenEnvironments), tabs: chosenTabs }
    execute({ query, options: { matchCase, wholeWord, regularExpression }, target }, false)
  }

  const kinds = useMemo(() => (kindFilter === 'all' ? null : new Set<FieldKind>([kindFilter])), [kindFilter])
  const filtered = useMemo(() => {
    if (!run?.outcome.ok) return null
    const results = run.outcome.results
    return { tabs: filterByKind(results.tabs, kinds), collections: filterByKind(results.collections, kinds), environments: filterByKind(results.environments, kinds) }
  }, [run, kinds])

  const visibleFieldKeys = useMemo(
    () => (filtered ? SEARCH_SCOPES.flatMap((candidate) => filtered[candidate].flatMap((entity) => entity.fields.map((result) => result.key))) : []),
    [filtered],
  )
  // Only fields still listed count: a filter change never replaces hidden fields.
  const selectedVisible = useMemo(() => visibleFieldKeys.filter((key) => selected.has(key)), [visibleFieldKeys, selected])
  const allSelected = visibleFieldKeys.length > 0 && selectedVisible.length === visibleFieldKeys.length

  const rows = useMemo(() => (filtered ? rowsOf(scope, filtered[scope]) : []), [filtered, scope])

  const handleReplace = async () => {
    if (!run || selectedVisible.length === 0) return
    setReplacing(true)
    try {
      await onReplace(selectedVisible, { query: run.query, options: run.options, replacement })
    } finally {
      setReplacing(false)
    }
  }

  const toggleFields = (keys: string[], on: boolean) => setSelected((current) => toggled(current, keys, on))

  const scopeLabel = (candidate: SearchScope) => {
    const count = filtered ? filtered[candidate].length : 0
    return `${t(`findReplace.scope.${candidate}`)} (${count})`
  }

  const renderField = (result: FieldResult) => {
    const snippets = matchSnippets(result.text, result.matches)
    const label = t(`findReplace.field.${result.label}`)
    return (
      <li key={result.key} className="fr-field">
        <label className="fr-field-label">
          <Checkbox checked={selected.has(result.key)} onChange={() => toggleFields([result.key], !selected.has(result.key))} />
          <span>
            {label}
            {result.detail ? <span className="fr-field-detail"> · {result.detail}</span> : null}
          </span>
          <span className="fr-field-count">
            {result.matches.length === 1 && !result.limited
              ? t('findReplace.matchCountOne')
              : t('findReplace.matchCountMany', { count: `${result.matches.length}${result.limited ? '+' : ''}` })}
          </span>
        </label>
        <div className="fr-snippets">
          {snippets.lines.map((line, index) => (
            <code key={index} className="fr-snippet">
              {line.clippedStart && <span className="fr-ellipsis">…</span>}
              {line.parts.map((part, partIndex) =>
                part.match ? (
                  <mark key={partIndex} className="fr-match">{part.text.replace(/\n/g, '↵')}</mark>
                ) : (
                  <span key={partIndex}>{part.text}</span>
                ),
              )}
              {line.clippedEnd && <span className="fr-ellipsis">…</span>}
            </code>
          ))}
          {snippets.hiddenMatches > 0 && (
            <span className="fr-more">
              {snippets.hiddenMatches === 1 ? t('findReplace.moreMatchesOne') : t('findReplace.moreMatchesMany', { count: snippets.hiddenMatches })}
            </span>
          )}
        </div>
      </li>
    )
  }

  const renderEntity = (entity: EntityResult) => {
    const keys = entity.fields.map((result) => result.key)
    const count = keys.filter((key) => selected.has(key)).length
    const ref = entity.ref
    const name = entity.name || t('common.unnamed')
    const openable = ref.kind === 'request' || ref.kind === 'example' || ref.kind === 'tab'
    return (
      <article className="fr-entity" aria-label={name}>
        <header className="fr-entity-header">
          <TriStateCheckbox
            checked={count === keys.length}
            partial={count > 0}
            onChange={() => toggleFields(keys, count !== keys.length)}
            aria-label={t('findReplace.selectEntity', { name })}
          />
          {entity.path.length > 0 && <span className="fr-entity-path">{entity.path.map((segment) => segment || t('common.unnamed')).join(' › ')} ›</span>}
          {ref.kind === 'request' && <RequestMethodBadge protocol={ref.request.protocol} method={ref.request.content.method} aria-hidden />}
          {ref.kind === 'tab' && (ref.example ? <ExampleBadge aria-hidden /> : <RequestMethodBadge protocol={ref.content.protocol} method={ref.content.method} aria-hidden />)}
          {ref.kind === 'example' && <ExampleBadge aria-hidden />}
          {(ref.kind === 'collection' || ref.kind === 'folder' || ref.kind === 'environment') && (
            <span className="fr-entity-kind">{t(`findReplace.entity.${ref.kind}`)}</span>
          )}
          <span className="fr-entity-name">{name}</span>
          {openable && (
            <Button variant="ghost" className="fr-entity-open" onClick={() => onOpen(ref)}>
              {t('findReplace.open')}
            </Button>
          )}
        </header>
        <ul className="fr-fields">{entity.fields.map(renderField)}</ul>
      </article>
    )
  }

  const renderRow = (row: ResultRow) =>
    row.kind === 'group' ? (
      <div className="fr-group">
        <span className="fr-group-name">{row.name || t('common.unnamed')}</span>
        <span className="fr-group-count">{row.count}</span>
      </div>
    ) : (
      renderEntity(row.entity)
    )

  const renderResults = () => {
    if (!run) {
      return <EmptyState icon={<SearchIcon size={20} />} title={t('findReplace.idleTitle')} description={t('findReplace.idleDescription')} />
    }
    if (!run.outcome.ok) {
      return <EmptyState title={run.outcome.reason === 'invalidRegularExpression' ? t('findReplace.invalidRegex') : t('findReplace.emptyQuery')} />
    }
    const totals = countMatches(SEARCH_SCOPES.flatMap((candidate) => filtered?.[candidate] ?? []))
    return (
      <>
        <div className="fr-results-header">
          <Tabs
            tabs={SEARCH_SCOPES.map((candidate) => ({ id: candidate, label: scopeLabel(candidate) }))}
            activeTab={scope}
            onChange={setScope}
            ariaLabel={t('findReplace.resultsLabel')}
            idPrefix="find-replace-"
            variant="compact"
            className="fr-scope-tabs"
          />
          <label className="fr-filter">
            <span className="fr-filter-label">{t('findReplace.filterLabel')}</span>
            <Select value={kindFilter} onChange={(event) => setKindFilter(event.target.value as FieldKind | 'all')}>
              <option value="all">{t('findReplace.kind.all')}</option>
              {FIELD_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`findReplace.kind.${kind}`)}
                </option>
              ))}
            </Select>
          </label>
        </div>
        <p className="fr-summary" role="status">
          {totals.limited
            ? t('findReplace.summaryLimited', { matches: totals.matches, query: run.query })
            : totals.matches === 1
              ? t('findReplace.summaryOne', { query: run.query })
              : t('findReplace.summaryMany', { matches: totals.matches, query: run.query })}
          {' '}
          {scope === 'tabs' ? t('findReplace.tabsNote') : t('findReplace.savedNote')}
        </p>
        <div
          id={`tabpanel-find-replace-${scope}`}
          role="tabpanel"
          aria-labelledby={`tab-find-replace-${scope}`}
          className="fr-results-list"
        >
          {rows.length === 0 ? (
            <EmptyState title={t('findReplace.noResults', { query: run.query })} />
          ) : (
            <VirtualizedList
              items={rows}
              getKey={(row) => row.key}
              estimatedRowHeight={96}
              renderItem={renderRow}
              ariaLabel={t(`findReplace.scope.${scope}`)}
              className="fr-virtual-list"
            />
          )}
        </div>
      </>
    )
  }

  const chooseGroup = (
    kind: 'collections' | 'environments',
    items: readonly NamedItem[],
    chosen: Set<string>,
    setChosen: (next: Set<string>) => void,
  ) => {
    const ids = items.map((item) => item.id)
    const count = ids.filter((id) => chosen.has(id)).length
    const disabled = where !== 'chosen'
    const isExpanded = expanded[kind]
    return (
      <div className="fr-choose-group">
        <div className="fr-choose-row">
          <label className="fr-option">
            <TriStateCheckbox
              checked={ids.length > 0 && count === ids.length}
              partial={count > 0}
              disabled={disabled || ids.length === 0}
              onChange={() => setChosen(toggled(chosen, ids, count !== ids.length))}
            />
            <span>{t(`findReplace.where.${kind}`, { count: ids.length })}</span>
          </label>
          {ids.length > 0 && (
            <button
              type="button"
              className="fr-expand"
              disabled={disabled}
              aria-expanded={isExpanded}
              aria-label={t(isExpanded ? 'findReplace.collapse' : 'findReplace.expand', { name: t(`findReplace.scope.${kind}`) })}
              onClick={() => setExpanded((current) => ({ ...current, [kind]: !current[kind] }))}
            >
              {isExpanded ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
            </button>
          )}
        </div>
        {isExpanded && !disabled && (
          <ul className="fr-choose-list">
            {items.map((item) => (
              <li key={item.id}>
                <label className="fr-option">
                  <Checkbox checked={chosen.has(item.id)} onChange={() => setChosen(toggled(chosen, [item.id], !chosen.has(item.id)))} />
                  <span>{item.name || t('common.unnamed')}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  const invalidRegex = queryProblem(query, { matchCase, wholeWord, regularExpression }) === 'invalidRegularExpression'

  return (
    <div className="fr-panel">
      <div className="fr-form">
        <form className="fr-section" onSubmit={handleFind} role="search" aria-label={t('findReplace.findLabel')}>
          <h3 className="fr-heading">{t('findReplace.findHeading')}</h3>
          <div className="fr-input-row">
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('findReplace.findPlaceholder')}
              aria-label={t('findReplace.findLabel')}
              aria-invalid={invalidRegex || undefined}
              mono
            />
            <Button type="submit" disabled={query === '' || invalidRegex}>
              {t('findReplace.find')}
            </Button>
          </div>
          {invalidRegex && <p className="fr-error">{t('findReplace.invalidRegex')}</p>}
          <div className="fr-options">
            <label className="fr-option">
              <Checkbox checked={matchCase} onChange={(event) => setMatchCase(event.target.checked)} />
              <span>{t('editorSearch.matchCase')}</span>
            </label>
            <label className="fr-option">
              <Checkbox checked={wholeWord} onChange={(event) => setWholeWord(event.target.checked)} />
              <span>{t('editorSearch.wholeWord')}</span>
            </label>
            <label className="fr-option">
              <Checkbox checked={regularExpression} onChange={(event) => setRegularExpression(event.target.checked)} />
              <span>{t('findReplace.regex')}</span>
            </label>
          </div>
        </form>

        <fieldset className="fr-section">
          <legend className="fr-heading">{t('findReplace.whereHeading')}</legend>
          <label className="fr-option">
            <input type="radio" name="find-replace-where" checked={where === 'everything'} onChange={() => setWhere('everything')} />
            <span>{t('findReplace.where.everything')}</span>
          </label>
          <label className="fr-option">
            <input type="radio" name="find-replace-where" checked={where === 'chosen'} onChange={() => setWhere('chosen')} />
            <span>{t('findReplace.where.chosen')}</span>
          </label>
          <div className="fr-choose" aria-disabled={where !== 'chosen'}>
            {chooseGroup('collections', collections, chosenCollections, setChosenCollections)}
            {chooseGroup('environments', environments, chosenEnvironments, setChosenEnvironments)}
            <label className="fr-option">
              <Checkbox checked={chosenTabs} disabled={where !== 'chosen'} onChange={(event) => setChosenTabs(event.target.checked)} />
              <span>{t('findReplace.scope.tabs')}</span>
            </label>
          </div>
        </fieldset>

        <div className="fr-section">
          <h3 className="fr-heading">{t('findReplace.replaceHeading')}</h3>
          <div className="fr-input-row">
            <Input
              value={replacement}
              onChange={(event) => setReplacement(event.target.value)}
              placeholder={t('findReplace.replacePlaceholder')}
              aria-label={t('findReplace.replaceLabel')}
              disabled={!run?.outcome.ok}
              mono
            />
            <Button onClick={() => void handleReplace()} disabled={selectedVisible.length === 0} isLoading={replacing}>
              {t('findReplace.replaceSelected', { count: selectedVisible.length })}
            </Button>
          </div>
          <label className="fr-option">
            <TriStateCheckbox
              checked={allSelected}
              partial={selectedVisible.length > 0}
              disabled={visibleFieldKeys.length === 0}
              onChange={() => setSelected(allSelected ? new Set() : new Set(visibleFieldKeys))}
            />
            <span>{t('findReplace.selectAll')}</span>
          </label>
        </div>
      </div>

      <section className="fr-results" aria-label={t('findReplace.resultsLabel')}>
        {renderResults()}
      </section>
    </div>
  )
}
