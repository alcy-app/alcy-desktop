import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { emptyRequestContent } from './collection-tree'
import { contentOf, isTabDirty, useWorkbenchState } from './use-workbench-state'

const noVariables: never[] = []
const noCollections: never[] = []

const saved = { ...emptyRequestContent('rest'), endpointUrl: '/api/tags' }
const replaced = { ...emptyRequestContent('rest'), endpointUrl: '/api/models' }

function openSavedRequest() {
  const hook = renderHook(() => useWorkbenchState(noVariables, '/workspace', noCollections))
  act(() => hook.result.current.openRequest('req-1', saved, 'Get Models', true, false))
  return hook
}

describe('tabs touched by workspace find and replace (spec 0167)', () => {
  it('a replaced draft stays unsaved', () => {
    const { result } = openSavedRequest()
    const tabId = result.current.activeTab.id

    act(() => result.current.replaceTabDraft(tabId, replaced))

    expect(result.current.activeTab.endpointUrl).toBe('/api/models')
    expect(result.current.activeTab.savedContent).toEqual(saved)
    expect(isTabDirty(result.current.activeTab)).toBe(true)
  })

  it('a tab without unsaved changes follows the new saved content', () => {
    const { result } = openSavedRequest()
    const tabId = result.current.activeTab.id

    act(() => result.current.followSavedContent(tabId, replaced))

    expect(contentOf(result.current.activeTab)).toEqual(replaced)
    expect(isTabDirty(result.current.activeTab)).toBe(false)
  })

  it('a tab with unsaved changes keeps its draft and moves its saved snapshot', () => {
    const { result } = openSavedRequest()
    const tabId = result.current.activeTab.id
    act(() => result.current.setEndpointUrl('/api/draft'))

    act(() => result.current.followSavedContent(tabId, replaced))

    expect(result.current.activeTab.endpointUrl).toBe('/api/draft')
    expect(result.current.activeTab.savedContent).toEqual(replaced)
    expect(isTabDirty(result.current.activeTab)).toBe(true)
  })
})
