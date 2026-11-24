import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { LanguageProvider } from '../../shared/i18n/LanguageProvider'
import { useSidebarTabPreference } from '../../shared/use-sidebar-tab-preference'
import { createExample, emptyExampleResponse, emptyRequestContent } from './collection-tree'
import { useOpenTabs } from './use-open-tabs'
import { useWorkbenchState } from './use-workbench-state'

const content = emptyRequestContent('rest')
const example = createExample('example-1', 'Example', content, emptyExampleResponse)
const runLog = (id: string) => ({
  id,
  label: id,
  detail: { id, flowName: id, startedAtMs: 0, finishedAtMs: 1, cancelled: false, nodes: [], edges: [], events: [], outputs: [] },
})

function setup() {
  return renderHook(() => {
    const preference = useSidebarTabPreference()
    const workbench = useWorkbenchState([], '/workspace', [])
    const tabs = useOpenTabs(workbench, { flows: [] })
    return { preference, workbench, tabs }
  }, { wrapper: ({ children }: { children: ReactNode }) => <LanguageProvider>{children}</LanguageProvider> })
}

describe('sidebar tab preference', () => {
  it('replaces previews by default across requests, examples and history', () => {
    const { result } = setup()
    expect(result.current.preference.alwaysOpenInNewTab).toBe(false)
    act(() => result.current.workbench.openRequest('request-1', content, 'First'))
    act(() => result.current.workbench.openRequest('request-2', content, 'Second'))
    expect(result.current.workbench.tabs).toHaveLength(1)
    expect(result.current.workbench.activeTab.requestId).toBe('request-2')
    act(() => result.current.workbench.openExample('request-1', example))
    expect(result.current.workbench.tabs).toHaveLength(1)
    act(() => result.current.workbench.openHistoryEntry('history-1', 'History', content, { status: 'idle' }))
    expect(result.current.workbench.tabs).toHaveLength(1)
    act(() => result.current.tabs.openRunLog(runLog('run-1')))
    expect(result.current.workbench.tabs).toHaveLength(0)
    act(() => result.current.tabs.openRunLog(runLog('run-2')))
    expect(result.current.tabs.runLogTabs.map((tab) => tab.id)).toEqual(['run-2'])
    act(() => result.current.tabs.closeRunLogPreview())
    expect(result.current.tabs.runLogTabs).toHaveLength(0)
  })

  it('keeps requests, examples and history in permanent tabs and reactivates open items', () => {
    const { result } = setup()
    act(() => result.current.preference.setAlwaysOpenInNewTab(true))
    act(() => result.current.workbench.openRequest('request-1', content, 'First'))
    act(() => result.current.workbench.openRequest('request-2', content, 'Second'))
    act(() => result.current.workbench.openExample('request-1', example))
    act(() => result.current.workbench.openHistoryEntry('history-1', 'History', content, { status: 'idle' }))
    act(() => result.current.workbench.openHistoryEntry('history-2', 'History 2', content, { status: 'idle' }))
    expect(result.current.workbench.tabs).toHaveLength(5)
    expect(result.current.workbench.tabs.every((tab) => tab.pinned)).toBe(true)
    act(() => result.current.workbench.openRequest('request-1', content, 'First'))
    expect(result.current.workbench.activeTab.requestId).toBe('request-1')
    act(() => result.current.workbench.openExample('request-1', example))
    act(() => result.current.workbench.openHistoryEntry('history-1', 'History', content, { status: 'idle' }))
    expect(result.current.workbench.tabs).toHaveLength(5)
    expect(result.current.workbench.activeTab.id).toBe('history:history-1')
    act(() => result.current.tabs.openRunLog(runLog('run-1')))
    act(() => result.current.tabs.openRunLog(runLog('run-2')))
    act(() => result.current.tabs.closeRunLogPreview())
    expect(result.current.workbench.tabs).toHaveLength(5)
    expect(result.current.tabs.runLogTabs.map((tab) => tab.id)).toEqual(['run-1', 'run-2'])
    expect(result.current.tabs.runLogTabs.every((tab) => tab.pinned)).toBe(true)
    act(() => result.current.preference.setAlwaysOpenInNewTab(false))
    act(() => result.current.workbench.openRequest('request-3', content, 'Third'))
    act(() => result.current.workbench.openRequest('request-4', content, 'Fourth'))
    expect(result.current.workbench.tabs).toHaveLength(6)
    expect(result.current.workbench.activeTab.requestId).toBe('request-4')
    expect(result.current.workbench.activeTab.pinned).toBe(false)
  })

  it('preserves previews that were open before the preference was enabled', () => {
    const { result } = setup()
    act(() => result.current.tabs.openRunLog(runLog('run-1')))
    act(() => result.current.workbench.openRequest('request-1', content, 'First'))
    act(() => result.current.preference.setAlwaysOpenInNewTab(true))
    act(() => result.current.tabs.closeRunLogPreview())
    act(() => result.current.workbench.openRequest('request-2', content, 'Second'))
    act(() => result.current.tabs.openRunLog(runLog('run-2')))
    expect(result.current.workbench.tabs).toHaveLength(2)
    expect(result.current.tabs.runLogTabs).toHaveLength(2)
  })
})
