import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  hideTool,
  initialToolPanels,
  isToolShown,
  parseToolPlaces,
  placeTool,
  showTool,
  toggleSplit,
  type ToolId,
  type ToolPlace,
  type ToolSide,
} from './tool-panels'

const PLACES_STORAGE_KEY = 'alcy:panel:tool-places'
const PANEL_FLOATING_STORAGE_KEY = 'alcy:panel:console-floating'

function read(storageKey: string): string | null {
  try {
    return window.localStorage.getItem(storageKey)
  } catch {
    return null
  }
}

function write(storageKey: string, value: string) {
  try {
    window.localStorage.setItem(storageKey, value)
  } catch {
    // Storage unavailable; the tools start at their previous places next time.
  }
}

/** Where each tool of the bottom panel is and which are open; the places are remembered on this machine. */
export function useToolPanels() {
  const [state, setState] = useState(() =>
    initialToolPanels(parseToolPlaces(read(PLACES_STORAGE_KEY)), read(PANEL_FLOATING_STORAGE_KEY) === 'on'),
  )
  const { places, panelFloating } = state
  useEffect(() => write(PLACES_STORAGE_KEY, JSON.stringify(places)), [places])
  useEffect(() => write(PANEL_FLOATING_STORAGE_KEY, panelFloating ? 'on' : 'off'), [panelFloating])

  const show = useCallback((tool: ToolId) => setState((current) => showTool(current, tool)), [])
  const hide = useCallback((tool: ToolId) => setState((current) => hideTool(current, tool)), [])
  const toggle = useCallback(
    (tool: ToolId) => setState((current) => (isToolShown(current, tool) ? hideTool(current, tool) : showTool(current, tool))),
    [],
  )
  const place = useCallback((tool: ToolId, next: ToolPlace) => setState((current) => placeTool(current, tool, next)), [])
  const select = useCallback(
    (side: ToolSide, tool: ToolId) => setState((current) => ({ ...current, active: { ...current.active, [side]: tool } })),
    [],
  )
  const split = useCallback(() => setState(toggleSplit), [])
  const closePanel = useCallback(() => setState((current) => ({ ...current, panelOpen: false })), [])
  const setPanelFloating = useCallback(
    (floating: boolean) => setState((current) => ({ ...current, panelFloating: floating })),
    [],
  )

  return useMemo(
    () => ({ state, show, hide, toggle, place, select, toggleSplit: split, closePanel, setPanelFloating }),
    [state, show, hide, toggle, place, select, split, closePanel, setPanelFloating],
  )
}

export type ToolPanels = ReturnType<typeof useToolPanels>
