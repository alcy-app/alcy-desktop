import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react'
import { fitRect, resizeRect, type PanelRect, type PanelSize, type ResizeEdge } from './panel-geometry'

const RESIZE_CURSORS: Record<ResizeEdge, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  w: 'ew-resize',
  e: 'ew-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
}

function loadRect(storageKey: string): PanelRect | null {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    if (typeof stored !== 'object' || stored === null) return null
    const { left, top, width, height } = stored as Partial<Record<keyof PanelRect, unknown>>
    if (![left, top, width, height].every((value) => typeof value === 'number' && Number.isFinite(value))) return null
    return { left, top, width, height } as PanelRect
  } catch {
    return null
  }
}

function saveRect(storageKey: string, rect: PanelRect) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(rect))
  } catch {
    // Storage failure affects persistence only; the panel stays where it was put this session.
  }
}

/**
 * The area floating panels stay in: from the top of `topRef` (the element right
 * below the title bar) to the top of `bottomRef` (the status bar).
 */
export function useFloatingBounds(topRef: RefObject<HTMLElement | null>, bottomRef: RefObject<HTMLElement | null>): PanelRect {
  const [bounds, setBounds] = useState<PanelRect>(() => ({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }))

  useEffect(() => {
    const top = topRef.current
    const bottom = bottomRef.current
    if (!top || !bottom || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const start = top.getBoundingClientRect()
      const height = bottom.getBoundingClientRect().top - start.top
      if (start.width <= 0 || height <= 0) return
      setBounds((current) =>
        current.left === start.left && current.top === start.top && current.width === start.width && current.height === height
          ? current
          : { left: start.left, top: start.top, width: start.width, height },
      )
    })
    observer.observe(top)
    observer.observe(bottom)
    return () => observer.disconnect()
  }, [topRef, bottomRef])

  return bounds
}

interface UseFloatingPanelOptions {
  /** The element the rect applies to while the panel floats. */
  elementRef: RefObject<HTMLElement | null>
  bounds: PanelRect
  minSize: PanelSize
  /** Where the panel floats the first time. */
  initialRect: (bounds: PanelRect) => PanelRect
  storageKey: string
}

/**
 * Rect of a floating panel, kept inside `bounds` and remembered on this
 * machine. While the pointer moves or resizes the panel, the rect goes straight
 * to the element and only reaches React state on release, so following the
 * pointer never rerenders the workbench.
 */
export function useFloatingPanel({ elementRef, bounds, minSize, initialRect, storageKey }: UseFloatingPanelOptions) {
  const [stored, setStored] = useState(() => loadRect(storageKey))
  // The stored rect is kept as is: a smaller window only holds the panel in while it is small.
  const rect = fitRect(stored ?? initialRect(bounds), bounds, minSize)
  const [resizing, setResizing] = useState<{ edge: ResizeEdge; startX: number; startY: number } | null>(null)

  /** Puts the element at `next` without committing it. */
  const show = (next: PanelRect) => {
    const element = elementRef.current
    if (!element) return
    for (const property of ['left', 'top', 'width', 'height'] as const) element.style[property] = `${next[property]}px`
  }
  const place = (next: PanelRect) => {
    setStored(next)
    saveRect(storageKey, next)
  }
  const fit = (next: PanelRect) => fitRect(next, bounds, minSize)

  // Read by the window listeners, which live for the whole gesture.
  const latestRef = useRef({ rect, bounds, minSize, show, place })
  useEffect(() => {
    latestRef.current = { rect, bounds, minSize, show, place }
  })

  useEffect(() => {
    if (!resizing) return
    let next: PanelRect | null = null

    const handlePointerMove = (event: PointerEvent) => {
      const { rect: from, bounds: area, minSize: min, show: apply } = latestRef.current
      next = resizeRect(from, resizing.edge, { x: event.clientX - resizing.startX, y: event.clientY - resizing.startY }, area, min)
      apply(next)
    }
    const finish = () => {
      if (next) latestRef.current.place(next)
      setResizing(null)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
  }, [resizing])

  const startResizing = useCallback((edge: ResizeEdge, event: ReactPointerEvent) => {
    if (event.button !== 0) return
    // No text selection while dragging the edge.
    event.preventDefault()
    setResizing({ edge, startX: event.clientX, startY: event.clientY })
  }, [])

  return { rect, fit, show, place, startResizing, resizeCursor: resizing && RESIZE_CURSORS[resizing.edge] }
}

export type FloatingPanel = ReturnType<typeof useFloatingPanel>
