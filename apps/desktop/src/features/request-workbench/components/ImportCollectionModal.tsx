import { useCallback, useEffect, useRef, useState } from 'react'
import { expandImportPaths } from '../../../bindings/expand-import-paths'
import { discardPreparedImport, type PrepareImportResult } from '../../../bindings/prepared-import'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Button } from '../../../shared/ui/Button'
import { InlineAlert } from '../../../shared/ui/InlineAlert'
import { Modal } from '../../../shared/ui/Modal'
import { importSelection, type ImportFailure, type PreparedImportSelection } from '../import-review'
import type { ExistingEnvironmentTarget } from '../import-variables'
import { ImportReview } from './ImportReview'
import { ImportSourceStep } from './ImportSourceStep'
import './import-collection-modal.css'

interface ImportCollectionModalProps {
  onClose: () => void
  onPrepareFromPath: (path: string) => Promise<PrepareImportResult>
  onPrepareFromUrl: (url: string) => Promise<PrepareImportResult>
  onPrepareFromText: (content: string) => Promise<PrepareImportResult>
  onImportPrepared: (items: PreparedImportSelection[]) => void
  /** Workspace environments a variable can be merged into. */
  existingEnvironments: ExistingEnvironmentTarget[]
  /** The workspace is trusted, so the review may offer to trust the imported scripts (spec 0162). */
  scriptsCanBeTrusted: boolean
}

function sourceName(path: string) {
  return path.replaceAll('\\', '/').split('/').filter(Boolean).at(-1) ?? path
}

/** Two steps: choose the source, then review what it brings before anything is saved. */
export function ImportCollectionModal({
  onClose,
  onPrepareFromPath,
  onPrepareFromUrl,
  onPrepareFromText,
  onImportPrepared,
  existingEnvironments,
  scriptsCanBeTrusted,
}: ImportCollectionModalProps) {
  const { t } = useLanguage()
  const transferred = useRef(false)
  const itemsRef = useRef<PreparedImportSelection[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null)
  const [items, setItems] = useState<PreparedImportSelection[]>([])
  const [failures, setFailures] = useState<ImportFailure[]>([])
  const [reviewing, setReviewing] = useState(false)

  useEffect(() => {
    itemsRef.current = items
  }, [items])

  const discardItems = useCallback((pending: PreparedImportSelection[]) => {
    for (const item of pending) void discardPreparedImport(item.summary.id)
  }, [])

  useEffect(
    () => () => {
      if (!transferred.current) discardItems(itemsRef.current)
    },
    [discardItems],
  )

  /** With nothing to import, the failures show in the source step, where another one can be chosen. */
  const showResults = useCallback(
    (next: PreparedImportSelection[], failed: ImportFailure[]) => {
      discardItems(itemsRef.current)
      setItems(next)
      setFailures(next.length > 0 ? failed : [])
      setError(next.length === 0 && failed.length > 0 ? failed.map(({ source, message }) => `${source}: ${message}`).join('\n') : null)
      setReviewing(next.length > 0)
    },
    [discardItems],
  )

  const preparePaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return
      setLoading(true)
      setError(null)
      const expanded = await expandImportPaths(paths)
      if (!expanded.ok || expanded.value.length === 0) {
        setLoading(false)
        setError(expanded.ok ? t('collections.importFolderEmpty') : expanded.error.message)
        return
      }

      const prepared: PreparedImportSelection[] = []
      const failed: ImportFailure[] = []
      for (const [index, path] of expanded.value.entries()) {
        setProgress({ current: index + 1, total: expanded.value.length })
        const result = await onPrepareFromPath(path)
        if (result.ok) prepared.push(importSelection(sourceName(path), result.value))
        else failed.push({ id: `failure:${index}`, source: sourceName(path), message: result.error.message })
      }
      setProgress(null)
      setLoading(false)
      showResults(prepared, failed)
    },
    [onPrepareFromPath, showResults, t],
  )

  const prepareSingle = async (source: string, prepare: () => Promise<PrepareImportResult>) => {
    setLoading(true)
    setError(null)
    const result = await prepare()
    setLoading(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    showResults([importSelection(source, result.value)], [])
  }

  const removeItem = (id: string) => {
    void discardPreparedImport(id)
    const rest = items.filter((item) => item.summary.id !== id)
    setItems(rest)
    if (rest.length === 0) {
      setFailures([])
      setReviewing(false)
    }
  }

  return (
    <Modal
      title={t(reviewing ? 'collections.importReviewTitle' : 'collections.importModalTitle')}
      closeAriaLabel={t('collections.closeModalAria')}
      onClose={onClose}
      className={`ui-modal--form ui-modal--wide ui-modal--top import-modal${reviewing ? ' import-modal--review import-modal--split' : ''}`}
    >
      {reviewing ? (
        <ImportReview
          items={items}
          failures={failures}
          existingEnvironments={existingEnvironments}
          scriptsCanBeTrusted={scriptsCanBeTrusted}
          onChange={(id, patch) => setItems((current) => current.map((item) => (item.summary.id === id ? { ...item, ...patch } : item)))}
          onRemove={removeItem}
          onDismissFailure={(id) => setFailures((current) => current.filter((failure) => failure.id !== id))}
          onBack={() => setReviewing(false)}
          onImport={() => {
            transferred.current = true
            onImportPrepared(items)
            onClose()
          }}
        />
      ) : (
        <>
          <ImportSourceStep
            loading={loading}
            progress={progress}
            onPaths={preparePaths}
            onUrl={(url) => void prepareSingle(url, () => onPrepareFromUrl(url))}
            onText={(content) => void prepareSingle(t('collections.importCodeSource'), () => onPrepareFromText(content))}
            onTabChange={() => {
              discardItems(items)
              setItems([])
              setFailures([])
              setError(null)
            }}
          />
          {items.length > 0 && !loading && (
            <div className="ui-modal-actions">
              <Button variant="ghost" onClick={() => setReviewing(true)}>{t('collections.importContinueReview')}</Button>
            </div>
          )}
          {error && <InlineAlert className="import-modal-error">{error}</InlineAlert>}
        </>
      )}
    </Modal>
  )
}
