import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useLanguage } from '../../shared/i18n/use-language'
import { useToast } from '../../shared/ui/use-toast'
import { scriptField, withBatchScript, type BatchScriptChange } from './batch-scripts'
import { mapRequests, type RequestContent, type TreeNode } from './collection-tree'
import type { WorkbenchTab } from './request-workbench.types'
import { contentOf } from './use-workbench-state'

export interface BatchScriptsDeps {
  rootPath: string
  commitCollections: (change: (current: TreeNode[]) => TreeNode[]) => Promise<void>
  tabs: WorkbenchTab[]
  replaceTabDraft: (tabId: string, content: RequestContent) => void
}

interface ScriptEdit {
  previous: string
  next: string
}

/** Tabs whose unsaved draft would overwrite the new script on the next save. Clean tabs follow the saved request on their own. */
function draftTabs(tabs: WorkbenchTab[]): WorkbenchTab[] {
  return tabs.filter((tab) => tab.dirty && tab.requestId !== null && !tab.example && !tab.flowNodeRef)
}

/** Adds one script to many saved requests in a single save, with an undo in the confirmation toast. */
export function useBatchScripts(deps: BatchScriptsDeps) {
  const { t } = useLanguage()
  const { showToast } = useToast()
  const latest = useRef(deps)
  useLayoutEffect(() => {
    latest.current = deps
  })
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  /** Returns whether the requests were saved. */
  return useCallback(
    async (requestIds: string[], change: BatchScriptChange): Promise<boolean> => {
      const field = scriptField(change.phase)
      const { rootPath } = latest.current
      const ids = new Set(requestIds)
      const saved = new Map<string, ScriptEdit>()
      const drafts = new Map<string, ScriptEdit>()
      const reportError = (error: unknown) =>
        showToast(t('batchScript.saveError', { message: error instanceof Error ? error.message : String(error) }), 'error')

      const undo = async () => {
        // The toast outlives the workbench: another workspace must not be written.
        if (!mounted.current || latest.current.rootPath !== rootPath) return
        let restored = 0
        try {
          await latest.current.commitCollections((current) =>
            mapRequests(current, (request) => {
              const edit = saved.get(request.id)
              // A script edited since then is the person's own work and stays.
              if (!edit || request.content[field] !== edit.next) return request
              restored += 1
              return { ...request, content: { ...request.content, [field]: edit.previous } }
            }),
          )
        } catch (error) {
          reportError(error)
          return
        }
        for (const tab of draftTabs(latest.current.tabs)) {
          const edit = drafts.get(tab.id) ?? saved.get(tab.requestId ?? '')
          const content = contentOf(tab)
          if (edit && content[field] === edit.next) latest.current.replaceTabDraft(tab.id, { ...content, [field]: edit.previous })
        }
        const kept = saved.size - restored
        showToast(kept === 0 ? t('batchScript.undone') : t('batchScript.undonePartially', { count: kept }))
      }

      try {
        await latest.current.commitCollections((current) =>
          mapRequests(current, (request) => {
            const content = ids.has(request.id) ? withBatchScript(request.content, change) : null
            if (!content) return request
            saved.set(request.id, { previous: request.content[field], next: content[field] })
            return { ...request, content }
          }),
        )
      } catch (error) {
        reportError(error)
        return false
      }

      for (const tab of draftTabs(latest.current.tabs)) {
        if (!ids.has(tab.requestId ?? '')) continue
        const draft = contentOf(tab)
        const content = withBatchScript(draft, change)
        if (!content) continue
        drafts.set(tab.id, { previous: draft[field], next: content[field] })
        latest.current.replaceTabDraft(tab.id, content)
      }

      showToast(t(saved.size === 1 ? 'batchScript.addedOne' : 'batchScript.addedMany', { count: saved.size }), 'success', {
        label: t('common.undo'),
        onSelect: () => void undo(),
      })
      return true
    },
    [showToast, t],
  )
}
