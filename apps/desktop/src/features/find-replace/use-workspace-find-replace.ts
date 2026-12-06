import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useLanguage } from '../../shared/i18n/use-language'
import { useToast } from '../../shared/ui/use-toast'
import type { EnvironmentState } from '../environments/environments.types'
import type { ExampleResponse, RequestContent, TreeNode } from '../request-workbench/collection-tree'
import type { WorkbenchTab } from '../request-workbench/request-workbench.types'
import { contentOf } from '../request-workbench/use-workbench-state'
import {
  replaceInCollections,
  replaceInEnvironments,
  replaceInTabs,
  selectionByEntity,
  type CollectionReplaceOutcome,
  type Replacement,
  type WorkspaceSearchSource,
} from './workspace-search'

interface EnvironmentsSnapshot {
  environments: EnvironmentState[]
  activeEnvironmentId: string | null
}

export interface WorkspaceFindReplaceDeps {
  collections: TreeNode[]
  commitCollections: (change: (current: TreeNode[]) => TreeNode[]) => Promise<void>
  environments: EnvironmentState[]
  commitEnvironments: (change: (current: EnvironmentsSnapshot) => EnvironmentsSnapshot) => Promise<void>
  tabs: WorkbenchTab[]
  replaceTabDraft: (tabId: string, content: RequestContent, exampleResponse?: ExampleResponse) => void
  followSavedContent: (tabId: string, content: RequestContent, exampleResponse?: ExampleResponse) => void
}

function sourceOf({ collections, environments, tabs }: Pick<WorkspaceFindReplaceDeps, 'collections' | 'environments' | 'tabs'>): WorkspaceSearchSource {
  return {
    collections,
    environments,
    tabs: tabs.map((tab) => ({
      id: tab.id,
      name: tab.name,
      content: contentOf(tab),
      ...(tab.example ? { exampleResponse: tab.example.response } : {}),
    })),
  }
}

/** Workspace find and replace (spec 0167): reads the current data on demand and writes replacements back. */
export function useWorkspaceFindReplace(deps: WorkspaceFindReplaceDeps) {
  const { t } = useLanguage()
  const { showToast } = useToast()
  const latest = useRef(deps)
  useLayoutEffect(() => {
    latest.current = deps
  })
  // Bumped once a replacement has been applied, so the panel searches the new data again.
  const [revision, setRevision] = useState(0)

  const { collections, environments, tabs } = deps
  /** Built only when a search runs, so typing in a tab does not rebuild it. */
  const readSource = useCallback(() => sourceOf({ collections, environments, tabs }), [collections, environments, tabs])

  /** Rewrites the selected fields. Drafts change first, so a tab of a request replaced in
   * both places ends up matching its new saved content. Returns the fields changed, or
   * null when a save failed. */
  const replace = useCallback(
    async (fieldKeys: Iterable<string>, change: Replacement): Promise<number | null> => {
      const selection = selectionByEntity(fieldKeys)
      const scopes = new Set([...selection.keys()].map((key) => key.slice(0, key.indexOf(':'))))
      let changedFields = 0

      if (scopes.has('tabs')) {
        const outcome = replaceInTabs(sourceOf(latest.current).tabs, selection, change)
        for (const tab of outcome.tabs) latest.current.replaceTabDraft(tab.tabId, tab.content, tab.exampleResponse)
        changedFields += outcome.changedFields
      }

      try {
        if (scopes.has('collections')) {
          let outcome: CollectionReplaceOutcome | null = null
          await latest.current.commitCollections((current) => {
            outcome = replaceInCollections(current, selection, change)
            return outcome.collections
          })
          const applied = outcome as CollectionReplaceOutcome | null
          if (applied) {
            const { tabs, followSavedContent } = latest.current
            for (const request of applied.requests) {
              for (const tab of tabs) {
                if (tab.requestId === request.id && !tab.example && !tab.flowNodeRef) followSavedContent(tab.id, request.content)
              }
            }
            for (const example of applied.examples) {
              for (const tab of tabs) {
                if (tab.example?.exampleId === example.id) followSavedContent(tab.id, example.content, example.response)
              }
            }
            changedFields += applied.changedFields
          }
        }

        if (scopes.has('environments')) {
          let fields = 0
          await latest.current.commitEnvironments((current) => {
            const outcome = replaceInEnvironments(current.environments, selection, change)
            fields = outcome.changedFields
            return { ...current, environments: outcome.environments }
          })
          changedFields += fields
        }
      } catch (error) {
        showToast(t('findReplace.replaceError', { message: error instanceof Error ? error.message : String(error) }), 'error')
        return null
      } finally {
        setRevision((current) => current + 1)
      }

      showToast(t(changedFields === 1 ? 'findReplace.replacedOne' : 'findReplace.replacedMany', { count: changedFields }))
      return changedFields
    },
    [showToast, t],
  )

  return { readSource, replace, revision }
}
