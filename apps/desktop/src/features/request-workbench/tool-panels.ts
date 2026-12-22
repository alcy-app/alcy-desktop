/** Tools of the bottom panel, in the order of the status bar buttons. */
export const TOOL_IDS = ['recording', 'console', 'findReplace'] as const
export type ToolId = (typeof TOOL_IDS)[number]

/** Sides of the bottom panel: everything is in `main` until something is placed at its right, in `side`. */
export type ToolSide = 'main' | 'side'
export type ToolPlace = ToolSide | 'floating'
/** Everything that floats over the workbench: the agent chat, the bottom panel and each tool detached from it. */
export const FLOATING_FRAMES = ['agent', 'panel', ...TOOL_IDS] as const
export type FloatingFrame = (typeof FLOATING_FRAMES)[number]

type ToolPlaces = Record<ToolId, ToolPlace>

export interface ToolPanelsState {
  places: ToolPlaces
  /** Tool each side was last showing; `activeTool` tells the one it shows now. */
  active: Record<ToolSide, ToolId>
  /** The bottom panel is open. Floating tools open and close on their own. */
  panelOpen: boolean
  /** The whole bottom panel is detached, floating over the window. */
  panelFloating: boolean
  /** Floating tools whose window is open. */
  openWindows: readonly ToolId[]
}

const DEFAULT_PLACES: ToolPlaces = { recording: 'main', console: 'main', findReplace: 'main' }

export function toolsAt({ places }: Pick<ToolPanelsState, 'places'>, place: ToolPlace): ToolId[] {
  return TOOL_IDS.filter((tool) => places[tool] === place)
}

export function isSplit(state: Pick<ToolPanelsState, 'places'>): boolean {
  return toolsAt(state, 'side').length > 0
}

/** The tool `side` shows: the last one picked there, or its first once that one is elsewhere. */
export function activeTool(state: ToolPanelsState, side: ToolSide): ToolId | null {
  const tools = toolsAt(state, side)
  return tools.includes(state.active[side]) ? state.active[side] : (tools[0] ?? null)
}

/** The bottom panel is on screen; with every tool floating there is nothing to show in it. */
export function isPanelShown(state: ToolPanelsState): boolean {
  return state.panelOpen && toolsAt(state, 'main').length > 0
}

/** The tool is on screen, not behind another tab. */
export function isToolShown(state: ToolPanelsState, tool: ToolId): boolean {
  const place = state.places[tool]
  return place === 'floating' ? state.openWindows.includes(tool) : isPanelShown(state) && activeTool(state, place) === tool
}

/** The left side is never the empty one: with nothing in it, the right side takes its place. */
function fillMain(state: ToolPanelsState): ToolPanelsState {
  if (toolsAt(state, 'main').length > 0) return state
  const promoted = toolsAt(state, 'side')
  // Emptied, the panel closes and goes back to the bottom, where tools return to.
  if (promoted.length === 0) return { ...state, panelOpen: false, panelFloating: false }
  const places = { ...state.places }
  for (const tool of promoted) places[tool] = 'main'
  return { ...state, places, active: { ...state.active, main: activeTool(state, 'side') ?? promoted[0] } }
}

/** Moves a tool to `place` and shows it there. */
export function placeTool(state: ToolPanelsState, tool: ToolId, place: ToolPlace): ToolPanelsState {
  const openWindows = state.openWindows.filter((other) => other !== tool)
  const places = { ...state.places, [tool]: place }
  if (place === 'floating') return fillMain({ ...state, places, openWindows: [...openWindows, tool] })
  return fillMain({ ...state, places, openWindows, active: { ...state.active, [place]: tool }, panelOpen: true })
}

/** Shows a tool wherever it was left. */
export function showTool(state: ToolPanelsState, tool: ToolId): ToolPanelsState {
  if (isToolShown(state, tool)) return state
  const place = state.places[tool]
  if (place === 'floating') return { ...state, openWindows: [...state.openWindows, tool] }
  return { ...state, panelOpen: true, active: { ...state.active, [place]: tool } }
}

/** Closes a floating tool's window, or the bottom panel the tool is in. */
export function hideTool(state: ToolPanelsState, tool: ToolId): ToolPanelsState {
  if (state.places[tool] !== 'floating') return { ...state, panelOpen: false }
  return { ...state, openWindows: state.openWindows.filter((other) => other !== tool) }
}

/** Splits the panel, with the tool shown at the right, or joins its sides again. */
export function toggleSplit(state: ToolPanelsState): ToolPanelsState {
  if (!isSplit(state)) {
    const tool = activeTool(state, 'main')
    return tool ? placeTool(state, tool, 'side') : state
  }
  const places = { ...state.places }
  for (const tool of toolsAt(state, 'side')) places[tool] = 'main'
  return { ...state, places, active: { ...state.active, main: activeTool(state, 'main') ?? state.active.main } }
}

/** Places read from storage; anything that is not one falls back to the default. */
export function parseToolPlaces(stored: string | null): ToolPlaces {
  let parsed: unknown
  try {
    parsed = JSON.parse(stored ?? 'null')
  } catch {
    return DEFAULT_PLACES
  }
  if (typeof parsed !== 'object' || parsed === null) return DEFAULT_PLACES
  const places = { ...DEFAULT_PLACES }
  for (const tool of TOOL_IDS) {
    const place = (parsed as Partial<Record<ToolId, unknown>>)[tool]
    if (place === 'main' || place === 'side' || place === 'floating') places[tool] = place
  }
  return places
}

export function initialToolPanels(places: ToolPlaces, panelFloating: boolean): ToolPanelsState {
  return fillMain({ places, active: { main: 'console', side: 'console' }, panelOpen: false, panelFloating, openWindows: [] })
}
