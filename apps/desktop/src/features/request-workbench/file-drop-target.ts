import type { FileDropPosition } from '../../bindings/on-file-drop'

/** Marks an element that handles files dropped on it by itself (e.g. the HAR
 * recorder opens a `.har` only in the panel). The window-wide import
 * (`ImportDropOverlay`) stands down while the pointer is over one. */
export const FILE_DROP_TARGET_ATTRIBUTE = 'data-file-drop-target'

/** Name of the visible drop target under `position`, or `null`. Uses the
 * bounding boxes rather than `elementFromPoint` so the window-wide overlay
 * on top does not hide the target; a hidden panel measures 0×0. */
export function fileDropTargetAt(position: FileDropPosition | undefined): string | null {
  if (!position) return null
  for (const element of document.querySelectorAll<HTMLElement>(`[${FILE_DROP_TARGET_ATTRIBUTE}]`)) {
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) continue
    if (position.x >= rect.left && position.x <= rect.right && position.y >= rect.top && position.y <= rect.bottom) {
      return element.getAttribute(FILE_DROP_TARGET_ATTRIBUTE)
    }
  }
  return null
}
