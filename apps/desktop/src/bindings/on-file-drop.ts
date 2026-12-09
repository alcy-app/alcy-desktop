import { getCurrentWebview } from '@tauri-apps/api/webview'

/** Pointer position in CSS pixels of the page (Tauri reports physical pixels). */
export interface FileDropPosition {
  x: number
  y: number
}

export type FileDropEvent =
  | { type: 'enter'; paths: string[]; position?: FileDropPosition }
  | { type: 'over'; position?: FileDropPosition }
  | { type: 'drop'; paths: string[]; position?: FileDropPosition }
  | { type: 'leave' }

export type UnlistenFn = () => void

function cssPosition(position: { x: number; y: number } | undefined): FileDropPosition | undefined {
  if (!position) return undefined
  const scale = window.devicePixelRatio || 1
  return { x: position.x / scale, y: position.y / scale }
}

/** Window in which a drop of the same files counts as a copy of the previous one. */
const DUPLICATE_DROP_MS = 1000

/** Registers a handler for files dragged over the window (a drag from the
 * OS, not the internal drag-and-drop that reorders the collection tree). It
 * is the Tauri webview's native event, with no DOM element filter: whoever
 * registers decides when the listener applies (e.g. only while a given tab or
 * modal is visible, or by `position`, see `file-drop-target.ts`).
 *
 * Outside a Tauri context (e.g. tests in jsdom) `getCurrentWebview` throws
 * synchronously; this catches it and returns a harmless unlisten, the same
 * resilience the other bindings have around `invoke`. */
export async function onFileDrop(handler: (event: FileDropEvent) => void): Promise<UnlistenFn> {
  // In a window with a webview, Tauri emits the same drop for the window and
  // for the webview, and the webview listener gets both (GTK may repeat the
  // event too). Without discarding the copies, each file would be imported
  // more than once.
  let lastDrop: { key: string; at: number } | null = null
  try {
    return await getCurrentWebview().onDragDropEvent((event) => {
      const payload = event.payload
      if (payload.type === 'drop') {
        const key = payload.paths.join('\0')
        const now = Date.now()
        if (lastDrop && lastDrop.key === key && now - lastDrop.at < DUPLICATE_DROP_MS) return
        lastDrop = { key, at: now }
      }
      if (payload.type === 'leave') {
        handler(payload)
        return
      }
      handler({ ...payload, position: cssPosition(payload.position) })
    })
  } catch {
    return () => {}
  }
}
