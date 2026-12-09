import { useEffect, useRef, useState } from 'react'
import { onFileDrop } from '../../../bindings/on-file-drop'
import { useLanguage } from '../../../shared/i18n/use-language'
import { ImportIcon, Spinner } from '../../../shared/ui/icons'
import { hasOpenModal, openModals } from '../../../shared/ui/open-modals'
import { useToast } from '../../../shared/ui/use-toast'
import type { ImportOutcome } from '../use-collections-state'
import { fileDropTargetAt } from '../file-drop-target'
import { isImportDropPath } from '../import-drop'
import './import-drop-overlay.css'

interface ImportDropOverlayProps {
  onImportFromPath: (path: string) => Promise<ImportOutcome>
}

/**
 * Imports without opening the modal: collection files, text files with curl
 * commands and folders dropped anywhere on the window. Images from "Share as
 * image" open the request as a draft through the same path. While the file is
 * over the window, a notice covers the screen; on drop, each path is imported
 * in turn and the notice blocks the app (pointer, keyboard and shortcuts) so
 * nothing changes behind it. With a modal open (including the import one,
 * which handles its own drag) nothing happens, and over an element that
 * takes its own drops (`file-drop-target.ts`) this one stands down.
 */
export function ImportDropOverlay({ onImportFromPath }: ImportDropOverlayProps) {
  const { t } = useLanguage()
  const { showToast } = useToast()
  const [state, setState] = useState<'idle' | 'dragging' | 'importing'>('idle')
  const importRef = useRef(onImportFromPath)
  const busyRef = useRef(false)
  const overlayRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    importRef.current = onImportFromPath
  })

  const importing = state === 'importing'
  useEffect(() => {
    if (!importing) return
    // Counts as a modal, so panel shortcuts stand down, and swallows the keys
    // before any other listener while the import runs.
    const token = Symbol('import-drop')
    openModals.push(token)
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    overlayRef.current?.focus()
    const swallow = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    window.addEventListener('keydown', swallow, true)
    return () => {
      window.removeEventListener('keydown', swallow, true)
      openModals.splice(openModals.indexOf(token), 1)
    }
  }, [importing])

  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined
    // Whether the files being dragged include one this overlay imports.
    let draggingImportable = false
    const stopDragging = () => setState((current) => (current === 'dragging' ? 'idle' : current))
    const followPointer = (position: Parameters<typeof fileDropTargetAt>[0]) => {
      if (!draggingImportable || hasOpenModal() || fileDropTargetAt(position) !== null) stopDragging()
      else setState((current) => (current === 'idle' ? 'dragging' : current))
    }

    void onFileDrop((event) => {
      if (event.type === 'enter') {
        draggingImportable = event.paths.some(isImportDropPath)
        followPointer(event.position)
        return
      }
      if (event.type === 'over') {
        followPointer(event.position)
        return
      }
      if (event.type === 'leave') {
        draggingImportable = false
        stopDragging()
        return
      }

      draggingImportable = false
      const paths = event.paths.filter(isImportDropPath)
      if (busyRef.current) return
      if (hasOpenModal() || paths.length === 0 || fileDropTargetAt(event.position) !== null) {
        stopDragging()
        return
      }
      busyRef.current = true
      setState('importing')
      void (async () => {
        for (const path of paths) {
          const result = await importRef.current(path)
          if (!result.ok) showToast(t('importDrop.error', { message: result.message }), 'error')
        }
        busyRef.current = false
        setState('idle')
      })()
    }).then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    })

    return () => {
      disposed = true
      unlisten?.()
    }
  }, [t, showToast])

  if (state === 'idle') return null

  return (
    <div
      ref={overlayRef}
      className={importing ? 'import-drop-overlay import-drop-overlay--busy' : 'import-drop-overlay'}
      role="status"
      aria-live="polite"
      aria-busy={importing || undefined}
      tabIndex={-1}
    >
      <div className="import-drop-overlay-card">
        <span className="import-drop-overlay-icon">{importing ? <Spinner size={24} /> : <ImportIcon size={24} />}</span>
        <p className="import-drop-overlay-title">
          {importing ? t('importDrop.importing') : t('importDrop.title')}
        </p>
        {state === 'dragging' && <p className="import-drop-overlay-hint">{t('importDrop.hint')}</p>}
      </div>
    </div>
  )
}
