import { describe, expect, it } from 'vitest'
import { activeTool, hideTool, initialToolPanels, isPanelShown, isToolShown, parseToolPlaces, placeTool, showTool, toggleSplit, toolsAt } from './tool-panels'

const open = () => showTool(initialToolPanels(parseToolPlaces(null), false), 'console')

describe('tool panels', () => {
  it('starts closed with every tool in the panel', () => {
    const state = initialToolPanels(parseToolPlaces(null), false)
    expect(isPanelShown(state)).toBe(false)
    expect(toolsAt(state, 'main')).toEqual(['recording', 'console', 'findReplace'])
  })

  it('puts the right side in the place of an emptied left side', () => {
    let state = placeTool(open(), 'console', 'side')
    state = placeTool(state, 'findReplace', 'side')
    state = placeTool(state, 'recording', 'floating')
    expect(toolsAt(state, 'main')).toEqual(['console', 'findReplace'])
    expect(toolsAt(state, 'side')).toEqual([])
    expect(activeTool(state, 'main')).toBe('findReplace')
  })

  it('keeps a lone tool on the left when asked to split', () => {
    const lone = placeTool(placeTool(open(), 'recording', 'floating'), 'findReplace', 'floating')
    expect(toolsAt(toggleSplit(lone), 'main')).toEqual(['console'])
  })

  it('closes and docks the panel once every tool left it', () => {
    let state = { ...open(), panelFloating: true }
    for (const tool of ['recording', 'console', 'findReplace'] as const) state = placeTool(state, tool, 'floating')
    expect(isPanelShown(state)).toBe(false)
    expect(state.panelFloating).toBe(false)
    expect(isPanelShown(placeTool(state, 'console', 'main'))).toBe(true)
  })

  it('opens and closes floating tools and the panel separately', () => {
    let state = placeTool(open(), 'console', 'floating')
    state = hideTool(state, 'recording')
    expect(isToolShown(state, 'recording')).toBe(false)
    expect(isToolShown(state, 'console')).toBe(true)
    state = hideTool(showTool(state, 'recording'), 'console')
    expect(isToolShown(state, 'console')).toBe(false)
    expect(isToolShown(state, 'recording')).toBe(true)
  })

  it('ignores stored places it cannot read', () => {
    expect(parseToolPlaces('{')).toEqual(parseToolPlaces(null))
    expect(parseToolPlaces('{"console":"elsewhere","recording":"side","other":"main"}')).toEqual({ recording: 'side', console: 'main', findReplace: 'main' })
  })
})
