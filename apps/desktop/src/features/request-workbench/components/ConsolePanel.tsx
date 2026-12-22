import { useEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ErrorBoundary } from '../../../shared/crash-recovery/ErrorBoundary'
import { useLanguage } from '../../../shared/i18n/use-language'
import { FloatingPanelHandles } from '../../../shared/panel-dock/FloatingPanelHandles'
import { PanelDockOverlay } from '../../../shared/panel-dock/PanelDockOverlay'
import {
  dockPreviewRect,
  FLOATING_SNAP_PX,
  rectContains,
  TEAR_OFF_PX,
  unionRect,
  type PanelRect,
  type PanelSide,
} from '../../../shared/panel-dock/panel-geometry'
import { useFloatingPanel } from '../../../shared/panel-dock/use-floating-panel'
import type { FloatingStack } from '../../../shared/panel-dock/use-floating-stack'
import { usePanelDockDrag, usePanelDrag, type PanelDragSession } from '../../../shared/panel-dock/use-panel-dock-drag'
import { usePanelHost } from '../../../shared/panel-dock/use-panel-host'
import { ResizeHandle } from '../../../shared/ResizeHandle'
import { Button } from '../../../shared/ui/Button'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { IconButton } from '../../../shared/ui/IconButton'
import { CloseIcon, DetachPanelIcon, DockPanelIcon, PanelRightIcon } from '../../../shared/ui/icons'
import { MenuItem } from '../../../shared/ui/Menu'
import { Tabs } from '../../../shared/ui/Tabs'
import { useResizablePanel } from '../../../shared/use-resizable-panel'
import { activeTool, isPanelShown, isSplit, placeTool, TOOL_IDS, toolsAt, type FloatingFrame, type ToolId, type ToolPlace, type ToolSide } from '../tool-panels'
import type { ConsoleEntry } from '../use-console-state'
import { useSplitRatio } from '../use-split-ratio'
import type { ToolPanels } from '../use-tool-panels'
import { ConsoleLogView } from './ConsoleLogView'
import { HarRecorderView, type HarRecorderControls } from './HarRecorderView'
import { TabMenuSurface } from './TabMenuSurface'
import './console-panel.css'

const PANEL_SIDES = ['bottom'] as const satisfies readonly PanelSide[]
const PANEL_MIN_SIZE = { width: 420, height: 200 }
const WINDOW_MIN_SIZE = { width: 360, height: 200 }
const FLOATING_MARGIN_PX = 24
/** Windows detached without dragging open one step apart, so none starts right over another. */
const WINDOW_CASCADE_PX = 32

const TOOL_LABEL_KEYS = {
  recording: 'devConsole.recorderTab',
  console: 'devConsole.title',
  findReplace: 'findReplace.tab',
} as const satisfies Record<ToolId, string>
const TOOL_ERROR_AREAS: Record<ToolId, string> = { recording: 'har recorder', console: 'console', findReplace: 'find and replace' }

/** First time detached: centered above the status bar. */
function initialRect(bounds: PanelRect, maxWidth: number, offset = 0): PanelRect {
  const width = Math.min(maxWidth, bounds.width - 2 * FLOATING_MARGIN_PX)
  const height = 360
  return {
    left: bounds.left + (bounds.width - width) / 2 + offset,
    top: bounds.top + bounds.height - height - FLOATING_MARGIN_PX - offset,
    width,
    height,
  }
}

interface ToolWindowOptions {
  panels: ToolPanels
  bounds: PanelRect
  /** The bottom panel and its sides, measured when a drag starts. */
  wrapperRef: RefObject<HTMLElement | null>
  mainRef: RefObject<HTMLElement | null>
  sideRef: RefObject<HTMLElement | null>
  /** Share of the panel its left side takes when split, and the panel's height at the bottom. */
  mainRatio: number
  panelHeight: number
  onMoved: (tool: ToolId, place: ToolPlace) => void
}

/** What each tool has wherever it is: its content's element, its floating rect and the drag that moves it. */
function useToolWindow(
  tool: ToolId,
  elementRef: RefObject<HTMLElement | null>,
  { panels, bounds, wrapperRef, mainRef, sideRef, mainRatio, panelHeight, onMoved }: ToolWindowOptions,
) {
  const { state } = panels
  const place = state.places[tool]
  const floating = useFloatingPanel({
    elementRef,
    bounds,
    minSize: WINDOW_MIN_SIZE,
    initialRect: (area) => initialRect(area, 640, TOOL_IDS.indexOf(tool) * WINDOW_CASCADE_PX),
    storageKey: `alcy:panel:tool-${tool}-floating-rect`,
  })

  const measure = (): PanelDragSession<ToolSide> | null => {
    const from = { floating: elementRef, main: mainRef, side: sideRef }[place]
    const panel = unionRect([from.current?.getBoundingClientRect()])
    if (!panel) return null
    /** The bottom panel, when there is one to drop the tool in. */
    const area = unionRect([wrapperRef.current?.getBoundingClientRect()])
    const side = unionRect([sideRef.current?.getBoundingClientRect()])
    return {
      panel,
      placeAt: (point) => {
        const overPanel = area !== null && rectContains(area, point, place === 'floating' ? 0 : TEAR_OFF_PX)
        const atBottom = !(area && state.panelFloating) && Math.abs(bounds.top + bounds.height - point.y) <= FLOATING_SNAP_PX
        if (!overPanel && !atBottom) return 'floating'
        if (!area) return 'main'
        return point.x >= (side ? side.left : area.left + area.width / 2) ? 'side' : 'main'
      },
      previewRect: (target) => {
        if (!area) return dockPreviewRect('bottom', bounds, panelHeight)
        const next = placeTool(state, tool, target)
        if (!isSplit(next)) return area
        const mainWidth = area.width * mainRatio
        return next.places[tool] === 'main'
          ? { ...area, width: mainWidth }
          : { ...area, left: area.left + mainWidth, width: area.width - mainWidth }
      },
    }
  }
  const drag = usePanelDrag<ToolSide>({
    place,
    measure,
    floating,
    onPlace: (next) => {
      // Dropped at the bottom edge with no panel there: it opens docked, even if it floated before.
      if (next !== 'floating' && !isPanelShown(state)) panels.setPanelFloating(false)
      onMoved(tool, next)
    },
  })
  const { element: hostElement, attach: attachHost } = usePanelHost('console-tool-host')
  return { floating, drag, hostElement, attachHost }
}

interface ConsolePanelProps {
  panels: ToolPanels
  /** The area the panel and the tool windows float in. */
  bounds: PanelRect
  stack: FloatingStack<FloatingFrame>
  entries: ConsoleEntry[]
  onClear: () => void
  onRemove: (id: string) => void
  recorder: HarRecorderControls
  /** Workspace find and replace (spec 0167); stays mounted while it is open. */
  findReplace: ReactNode
}

/**
 * The bottom panel and the tools detached from it (specs 0173 and 0178). A tab
 * dragged out of the panel floats on its own; dropped on the right half of the
 * panel, it splits it. Always rendered: it draws nothing while all is closed.
 */
export function ConsolePanel({ panels, bounds, stack, entries, onClear, onRemove, recorder, findReplace }: ConsolePanelProps) {
  const { t } = useLanguage()
  const { state } = panels
  const { places, panelFloating } = state
  const panelShown = isPanelShown(state)
  const split = isSplit(state)

  const wrapperRef = useRef<HTMLDivElement>(null)
  const sidesRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const sideRef = useRef<HTMLDivElement>(null)
  const recordingRef = useRef<HTMLElement>(null)
  const consoleRef = useRef<HTMLElement>(null)
  const findReplaceRef = useRef<HTMLElement>(null)

  const panelSize = useResizablePanel({
    initialSize: 320,
    minSize: 140,
    maxSize: 480,
    axis: 'vertical',
    direction: 'reverse',
    storageKey: 'alcy:panel:console',
  })
  const divider = useSplitRatio(sidesRef)
  const floatingPanel = useFloatingPanel({
    elementRef: wrapperRef,
    bounds,
    minSize: PANEL_MIN_SIZE,
    initialRect: (area) => initialRect(area, 900),
    storageKey: 'alcy:panel:console-floating-rect',
  })
  const panelDrag = usePanelDockDrag({
    place: panelFloating ? 'floating' : 'bottom',
    sides: PANEL_SIDES,
    measureRegion: () => bounds,
    measurePanel: () => unionRect([wrapperRef.current?.getBoundingClientRect()]),
    previewRect: () => dockPreviewRect('bottom', bounds, panelSize.size),
    floating: floatingPanel,
    onPlace: (place) => panels.setPanelFloating(place === 'floating'),
  })

  const placeAndRaise = (tool: ToolId, place: ToolPlace) => {
    panels.place(tool, place)
    stack.raise(place === 'floating' ? tool : 'panel')
  }
  const toolWindowOptions = {
    panels,
    bounds,
    wrapperRef,
    mainRef,
    sideRef,
    mainRatio: divider.ratio,
    panelHeight: panelSize.size,
    onMoved: placeAndRaise,
  }
  const windows = {
    recording: useToolWindow('recording', recordingRef, toolWindowOptions),
    console: useToolWindow('console', consoleRef, toolWindowOptions),
    findReplace: useToolWindow('findReplace', findReplaceRef, toolWindowOptions),
  }
  const windowRefs = { recording: recordingRef, console: consoleRef, findReplace: findReplaceRef }

  const [menu, setMenu] = useState<{ tool: ToolId; x: number; y: number } | null>(null)
  const openMenu = (tool: ToolId, event: ReactMouseEvent) => {
    event.preventDefault()
    setMenu({ tool, x: event.clientX, y: event.clientY })
  }

  // Moved by a button or a menu, the tool takes the focus the old place would lose.
  const focusToolRef = useRef<ToolId | null>(null)
  useEffect(() => {
    const tool = focusToolRef.current
    focusToolRef.current = null
    if (tool) document.getElementById(places[tool] === 'floating' ? `console-window-${tool}` : `tab-console-panel-${tool}`)?.focus()
  }, [places])
  const moveTool = (tool: ToolId, place: ToolPlace) => {
    setMenu(null)
    focusToolRef.current = tool
    placeAndRaise(tool, place)
  }
  const handleToggleSplit = () => {
    focusToolRef.current = activeTool(state, 'main')
    panels.toggleSplit()
  }

  const toolLabel = (tool: ToolId) =>
    tool === 'recording' ? (
      <span className="console-panel-tab-label">
        {recorder.recording && <span className="console-panel-rec-dot" aria-hidden="true" />}
        {t(TOOL_LABEL_KEYS[tool])}
      </span>
    ) : (
      t(TOOL_LABEL_KEYS[tool])
    )
  /** An error in one tool stays in it: the rest of the app keeps working. */
  const panelError = (retry: () => void) => (
    <EmptyState
      title={t('devConsole.panelErrorTitle')}
      description={t('devConsole.panelErrorDescription')}
      action={<Button variant="ghost" size="sm" onClick={retry}>{t('common.retry')}</Button>}
    />
  )
  const contents: Record<ToolId, ReactNode> = {
    recording: <HarRecorderView recorder={recorder} />,
    console: <ConsoleLogView entries={entries} onClear={onClear} onRemove={onRemove} />,
    findReplace,
  }

  const dockedCount = toolsAt(state, 'main').length + toolsAt(state, 'side').length
  const panelActions = (
    <div className="console-panel-actions">
      {dockedCount > 1 && (
        <IconButton
          icon={<PanelRightIcon size={12} />}
          label={split ? t('panelDock.join') : t('panelDock.split')}
          aria-pressed={split}
          onClick={handleToggleSplit}
        />
      )}
      <IconButton
        icon={panelFloating ? <DockPanelIcon size={12} /> : <DetachPanelIcon size={12} />}
        label={panelFloating ? t('panelDock.attach') : t('panelDock.detach')}
        onClick={() => panels.setPanelFloating(!panelFloating)}
      />
      <IconButton icon={<CloseIcon size={12} />} label={t('devConsole.closeAria')} onClick={panels.closePanel} />
    </div>
  )
  const renderSide = (side: ToolSide) => {
    const tools = toolsAt(state, side)
    const active = activeTool(state, side)
    if (!active) return null
    return (
      <div
        ref={side === 'main' ? mainRef : sideRef}
        className="console-panel"
        style={split && side === 'main' ? { flex: `0 1 ${divider.ratio * 100}%` } : undefined}
      >
        <header className="console-panel-header panel-drag-header" onPointerDown={panelDrag.startDrag}>
          <Tabs
            tabs={tools.map((tool) => ({ id: tool, label: toolLabel(tool) }))}
            activeTab={active}
            onChange={(tool) => panels.select(side, tool)}
            ariaLabel={side === 'main' ? t('devConsole.toolsLabel') : t('devConsole.toolsSideLabel')}
            idPrefix="console-panel-"
            className="console-panel-tabs"
            tabProps={(tool) => ({
              onPointerDown: windows[tool].drag.startDrag,
              onContextMenu: (event) => openMenu(tool, event),
            })}
          />
          {(side === 'side' || !split) && panelActions}
        </header>
        {tools.map((tool) => (
          <div
            key={tool}
            ref={windows[tool].attachHost}
            id={`tabpanel-console-panel-${tool}`}
            role="tabpanel"
            aria-labelledby={`tab-console-panel-${tool}`}
            className="console-panel-content ui-tabpanel-motion"
            hidden={tool !== active}
          />
        ))}
      </div>
    )
  }

  const openTools = TOOL_IDS.filter((tool) => (places[tool] === 'floating' ? state.openWindows.includes(tool) : panelShown))
  const toolDragging = TOOL_IDS.find((tool) => windows[tool].drag.moving)
  const toolPreview = toolDragging ? windows[toolDragging].drag.preview : null
  const toolPreviewLabel = () => {
    if (!toolDragging || !toolPreview) return null
    if (toolPreview.place === 'floating') return t('agent.dock.floating')
    const next = placeTool(state, toolDragging, toolPreview.place)
    if (!panelShown || !isSplit(next)) return t('panelDock.inPanel')
    return t(next.places[toolDragging] === 'side' ? 'agent.dock.right' : 'agent.dock.left')
  }
  const resizeCursor =
    floatingPanel.resizeCursor ??
    TOOL_IDS.map((tool) => windows[tool].floating.resizeCursor).find((cursor) => cursor !== null) ??
    (panelSize.isResizing ? 'row-resize' : divider.isResizing ? 'col-resize' : null)

  return (
    <>
      {panelShown && !panelFloating && (
        <ResizeHandle ariaLabel={t('workbench.resize.console')} orientation="horizontal" onPointerDown={panelSize.startResizing} />
      )}
      {panelShown && (
        <div
          ref={wrapperRef}
          className={`rw-console-wrapper${panelFloating ? ' floating-panel' : ''}`}
          style={panelFloating ? { ...floatingPanel.rect, ...stack.styleOf('panel') } : { height: panelSize.size }}
          onPointerDownCapture={() => stack.raise('panel')}
          onFocusCapture={() => stack.raise('panel')}
        >
          <div ref={sidesRef} className="console-panel-sides" data-split={split || undefined}>
            {renderSide('main')}
            {split && <ResizeHandle ariaLabel={t('workbench.resize.consoleSides')} orientation="vertical" {...divider.handleProps} />}
            {split && renderSide('side')}
          </div>
          {panelFloating && <FloatingPanelHandles onResizeStart={floatingPanel.startResizing} />}
        </div>
      )}

      {openTools
        .filter((tool) => places[tool] === 'floating')
        .map((tool) => (
          <section
            key={tool}
            ref={windowRefs[tool]}
            id={`console-window-${tool}`}
            className="floating-panel"
            style={{ ...windows[tool].floating.rect, ...stack.styleOf(tool) }}
            aria-label={t(TOOL_LABEL_KEYS[tool])}
            tabIndex={-1}
            onPointerDownCapture={() => stack.raise(tool)}
            onFocusCapture={() => stack.raise(tool)}
          >
            <div className="console-panel">
              <header className="console-panel-header panel-drag-header" onPointerDown={windows[tool].drag.startDrag}>
                <span className="console-panel-title">{toolLabel(tool)}</span>
                <div className="console-panel-actions">
                  <IconButton
                    icon={<DockPanelIcon size={12} />}
                    label={t('panelDock.attachTool', { name: t(TOOL_LABEL_KEYS[tool]) })}
                    onClick={() => moveTool(tool, 'main')}
                  />
                  <IconButton
                    icon={<CloseIcon size={12} />}
                    label={t('panelDock.closeTool', { name: t(TOOL_LABEL_KEYS[tool]) })}
                    onClick={() => panels.hide(tool)}
                  />
                </div>
              </header>
              <div ref={windows[tool].attachHost} className="console-panel-content" />
            </div>
            <FloatingPanelHandles onResizeStart={windows[tool].floating.startResizing} />
          </section>
        ))}

      {/* After every place a tool can be shown at, so its element is in the document before the content lays out. */}
      {openTools.map((tool) => {
        const raise = () => stack.raise(places[tool] === 'floating' ? tool : 'panel')
        return createPortal(
          <div className="console-tool-content" onPointerDownCapture={raise} onFocusCapture={raise}>
            <ErrorBoundary area={TOOL_ERROR_AREAS[tool]} fallback={panelError}>
              {contents[tool]}
            </ErrorBoundary>
          </div>,
          windows[tool].hostElement,
          tool,
        )
      })}

      {menu && places[menu.tool] !== 'floating' && (
        <TabMenuSurface x={menu.x} y={menu.y} label={t(TOOL_LABEL_KEYS[menu.tool])} onClose={() => setMenu(null)}>
          {places[menu.tool] === 'side' ? (
            <MenuItem label={t('panelDock.moveLeft')} onSelect={() => moveTool(menu.tool, 'main')} />
          ) : (
            dockedCount > 1 && <MenuItem label={t('panelDock.moveRight')} onSelect={() => moveTool(menu.tool, 'side')} />
          )}
          <MenuItem label={t('panelDock.detachTool')} onSelect={() => moveTool(menu.tool, 'floating')} />
        </TabMenuSurface>
      )}

      {resizeCursor && <div className="resize-drag-overlay" style={{ cursor: resizeCursor }} />}
      <PanelDockOverlay
        moving={panelDrag.moving || toolDragging !== undefined}
        preview={toolPreview ?? panelDrag.preview}
        label={toolDragging ? toolPreviewLabel() : panelDrag.preview && t(`agent.dock.${panelDrag.preview.place}`)}
      />
    </>
  )
}
