import { useEffect, useRef, useState } from 'react'
import { onFileDrop, type FileDropPosition } from '../../bindings/on-file-drop'
import { hasOpenModal } from '../../shared/ui/open-modals'
import { fileDropTargetAt } from './file-drop-target'
import { isHarDropPath } from './har-import'

export const HAR_RECORDER_DROP_TARGET = 'har-recorder'

/** Files dragged from the system onto the recorder panel (marked with
 * `data-file-drop-target="har-recorder"`). `dragging` is true while a `.har`
 * or `.json` is over the panel; dropping hands those paths to `onDrop`. The
 * window-wide import stands down over the panel. */
export function useHarFileDrop(onDrop: (paths: string[]) => void) {
  const [dragging, setDragging] = useState(false)
  const onDropRef = useRef(onDrop)
  useEffect(() => {
    onDropRef.current = onDrop
  })

  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined
    let draggingHar = false
    const overPanel = (position: FileDropPosition | undefined) =>
      draggingHar && !hasOpenModal() && fileDropTargetAt(position) === HAR_RECORDER_DROP_TARGET

    void onFileDrop((event) => {
      if (event.type === 'leave') {
        draggingHar = false
        setDragging(false)
        return
      }
      if (event.type === 'enter') draggingHar = event.paths.some(isHarDropPath)
      if (event.type !== 'drop') {
        setDragging(overPanel(event.position))
        return
      }
      draggingHar = event.paths.some(isHarDropPath)
      const dropped = overPanel(event.position)
      draggingHar = false
      setDragging(false)
      if (dropped) onDropRef.current(event.paths.filter(isHarDropPath))
    }).then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    })

    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  return dragging
}
