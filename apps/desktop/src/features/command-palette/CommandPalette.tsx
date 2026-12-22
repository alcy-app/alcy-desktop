import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { listMockServers, type MockServerSummaryDto } from '../../bindings/mock-servers'
import { useLanguage } from '../../shared/i18n/use-language'
import { ShortcutKeys } from '../../shared/shortcuts/ShortcutKeys'
import { comboFromEvent, findShortcutAction, isShortcutFor, type ShortcutAction } from '../../shared/shortcuts/shortcuts'
import { useShortcuts } from '../../shared/shortcuts/use-shortcuts'
import { SearchIcon } from '../../shared/ui/icons'
import { Kbd } from '../../shared/ui/Kbd'
import { useExitMotionRef } from '../../shared/ui/motion/exit-motion'
import { openModals } from '../../shared/ui/open-modals'
import { VirtualizedList, type VirtualizedListHandle } from '../request-workbench/components/VirtualizedList'
import { actionItems, contentItems, destinationItems, type PaletteContent, type PaletteItem, type PaletteModule, type PaletteTarget } from './palette-items'
import { loadPaletteRecents, rememberPaletteItem } from './palette-recents'
import { buildSearchIndex, highlightParts, searchItems } from './palette-search'
import './command-palette.css'

interface CommandPaletteProps extends Omit<PaletteContent, 'mockServers'> {
  rootPath: string
  /** Actions that can run right now; the others are left out instead of failing. */
  actions: ShortcutAction[]
  modules: PaletteModule[]
  /** Called after the palette closed itself. */
  onRun: (target: PaletteTarget) => void
  onClose: () => void
}

type PaletteRow = { key: string; heading: string } | { key: string; item: PaletteItem; position: number }

const ROW_HEIGHT = 32
const rowKey = (row: PaletteRow) => row.key

function useMockServers(rootPath: string): MockServerSummaryDto[] {
  const [servers, setServers] = useState<MockServerSummaryDto[]>([])
  useEffect(() => {
    let cancelled = false
    void listMockServers(rootPath).then((result) => {
      // A failure only leaves them out; the mock servers panel is where it is reported.
      if (!cancelled && result.ok) setServers(result.value.servers)
    })
    return () => {
      cancelled = true
    }
  }, [rootPath])
  return servers
}

function toRows(sections: { heading: string | null; items: PaletteItem[] }[]): PaletteRow[] {
  const rows: PaletteRow[] = []
  let position = 0
  for (const { heading, items } of sections) {
    if (items.length === 0) continue
    if (heading !== null) rows.push({ key: `heading:${heading}`, heading })
    for (const item of items) {
      position += 1
      rows.push({ key: item.id, item, position })
    }
  }
  return rows
}

/** Searches the workspace and runs actions from the keyboard. Everything is matched in memory, against what was loaded when it opened. */
export function CommandPalette({
  rootPath,
  actions,
  modules,
  collections,
  flows,
  flowFolders,
  environments,
  activeEnvironmentId,
  onRun,
  onClose,
}: CommandPaletteProps) {
  const { t } = useLanguage()
  const { bindings } = useShortcuts()
  const baseId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<VirtualizedListHandle>(null)
  const exitRef = useExitMotionRef<HTMLDivElement>()
  const mockServers = useMockServers(rootPath)
  const [recentIds] = useState(() => loadPaletteRecents(rootPath))
  const [query, setQuery] = useState('')
  /** The chosen item, or null for the first one. */
  const [activeId, setActiveId] = useState<string | null>(null)

  const commands = useMemo(
    () => ({ actions: actionItems(actions, bindings, t), destinations: destinationItems(modules, t) }),
    [actions, bindings, modules, t],
  )
  const index = useMemo(
    () =>
      buildSearchIndex([
        ...commands.actions,
        ...contentItems({ collections, flows, flowFolders, environments, activeEnvironmentId, mockServers }, t),
        ...commands.destinations,
      ]),
    [commands, collections, flows, flowFolders, environments, activeEnvironmentId, mockServers, t],
  )

  const searching = query.trim() !== ''
  const rows = useMemo(() => {
    if (searching) return toRows([{ heading: null, items: searchItems(index, query) }])
    const byId = new Map(index.map(({ item }) => [item.id, item]))
    const recents = recentIds.flatMap((id) => byId.get(id) ?? [])
    const isRecent = new Set(recents.map((item) => item.id))
    const others = (items: PaletteItem[]) => items.filter((item) => !isRecent.has(item.id))
    return toRows([
      { heading: t('commandPalette.recent'), items: recents },
      { heading: t('commandPalette.actions'), items: others(commands.actions) },
      { heading: t('commandPalette.destinations'), items: others(commands.destinations) },
    ])
  }, [searching, index, query, recentIds, commands, t])
  const options = useMemo(() => rows.flatMap((row) => ('item' in row ? [row.item] : [])), [rows])
  const activeIndex = Math.max(0, options.findIndex((item) => item.id === activeId))
  const active = options[activeIndex]

  // Takes the focus while open and gives it back, unless what ran moves it elsewhere.
  useLayoutEffect(() => {
    const previous = document.activeElement
    const token = Symbol('command-palette')
    openModals.push(token)
    inputRef.current?.focus()
    return () => {
      openModals.splice(openModals.indexOf(token), 1)
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  const showOption = (at: number) => {
    const item = options[at]
    if (!item) return
    setActiveId(item.id)
    // The first option also brings back the heading above it.
    listRef.current?.scrollToKey(at === 0 ? rows[0].key : item.id, 'nearest')
  }

  const run = (item: PaletteItem) => {
    rememberPaletteItem(rootPath, item.id)
    onClose()
    onRun(item.target)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return
    const last = options.length - 1
    const plain = !(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
    if (event.key === 'Escape' || isShortcutFor(bindings, 'openCommandPalette', comboFromEvent(event))) {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      showOption(activeIndex === last ? 0 : activeIndex + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      showOption(activeIndex === 0 ? last : activeIndex - 1)
    } else if (event.key === 'PageDown') {
      event.preventDefault()
      showOption(Math.min(last, activeIndex + 10))
    } else if (event.key === 'PageUp') {
      event.preventDefault()
      showOption(Math.max(0, activeIndex - 10))
    } else if (event.key === 'Enter' && plain) {
      event.preventDefault()
      if (active) run(active)
    } else if (event.key === 'Tab') {
      // The field is the only stop; focus must not reach the window behind.
      event.preventDefault()
    } else if ((event.ctrlKey || event.metaKey || event.altKey) && findShortcutAction(bindings, event)) {
      // App shortcuts wait until the palette closes.
      event.preventDefault()
    }
  }

  const optionId = (position: number) => `${baseId}-option-${position}`
  const count = options.length

  return createPortal(
    <div ref={exitRef} className="command-palette-backdrop" onMouseDown={onClose}>
      <div
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label={t('commandPalette.title')}
        onKeyDown={handleKeyDown}
        onMouseDown={(event) => {
          event.stopPropagation()
          // Clicking around never takes the focus from the field.
          if (event.target !== inputRef.current) event.preventDefault()
        }}
      >
        <div className="command-palette-field">
          <SearchIcon size={16} />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label={t('commandPalette.placeholder')}
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={`${baseId}-list`}
            aria-activedescendant={active ? optionId(activeIndex + 1) : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder={t('commandPalette.placeholder')}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActiveId(null)
              listRef.current?.scrollToTop()
            }}
          />
        </div>
        {count > 0 ? (
          <VirtualizedList
            ref={listRef}
            id={`${baseId}-list`}
            role="listbox"
            className="command-palette-list"
            ariaLabel={t('commandPalette.resultsAria')}
            items={rows}
            getKey={rowKey}
            estimatedRowHeight={ROW_HEIGHT}
            renderItem={(row) =>
              'heading' in row ? (
                <div className="command-palette-heading" role="presentation">
                  {row.heading}
                </div>
              ) : (
                <div
                  id={optionId(row.position)}
                  className="command-palette-option"
                  role="option"
                  aria-selected={row.position === activeIndex + 1}
                  aria-posinset={row.position}
                  aria-setsize={count}
                  // Not mouseenter: rows scrolled under a still pointer would take the selection.
                  onMouseMove={() => setActiveId(row.item.id)}
                  onClick={() => run(row.item)}
                >
                  <span className="command-palette-icon" aria-hidden="true">
                    {row.item.icon}
                  </span>
                  <span className="command-palette-label">
                    {highlightParts(row.item.label, query).map((part, at) => (part.match ? <mark key={at}>{part.text}</mark> : part.text))}
                  </span>
                  {row.item.detail && <span className="command-palette-detail">{row.item.detail}</span>}
                  {row.item.combo && <ShortcutKeys combo={row.item.combo} />}
                </div>
              )
            }
          />
        ) : (
          <p className="command-palette-empty">{t('commandPalette.empty', { query: query.trim() })}</p>
        )}
        <div className="command-palette-hints" aria-hidden="true">
          <span>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            {t('commandPalette.hint.navigate')}
          </span>
          <span>
            <Kbd>Enter</Kbd>
            {t('commandPalette.hint.run')}
          </span>
          <span>
            <Kbd>Esc</Kbd>
            {t('commandPalette.hint.close')}
          </span>
        </div>
        <p className="command-palette-status" role="status">
          {searching && count > 0 && (count === 1 ? t('commandPalette.resultCountOne') : t('commandPalette.resultCount', { count }))}
        </p>
      </div>
    </div>,
    document.body,
  )
}
