import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { placeAt, type PanelRect, type PanelSide, type Point } from './panel-geometry'
import type { FloatingPanel } from './use-floating-panel'

const DRAG_THRESHOLD_PX = 4

/** Header parts that keep their own pointer behavior instead of starting a drag. */
const NON_DRAGGABLE = 'button, a, input, textarea, select, [role="dialog"], [role="menu"]'

export interface PanelDockPreview<Place extends string = string> {
  place: Place | 'floating'
  rect: PanelRect
}

/** What a drag needs to know, measured when it starts. */
export interface PanelDragSession<Place extends string> {
  /** The panel as it is laid out now. */
  panel: PanelRect
  /** Where the panel would land if dropped at `point`. */
  placeAt: (point: Point) => Place | 'floating'
  /** The rect it would take at `place`. */
  previewRect: (place: Place) => PanelRect
}

interface UsePanelDragOptions<Place extends string> {
  place: Place | 'floating'
  /** Called when a drag starts; `null` when the panel cannot be dragged now. */
  measure: () => PanelDragSession<Place> | null
  floating: Pick<FloatingPanel, 'rect' | 'fit' | 'show' | 'place'>
  onPlace: (place: Place | 'floating') => void
}

interface DragState<Place extends string> extends PanelDragSession<Place> {
  start: Point
  /** Where the panel lands if released now; `null` until the drag passes the threshold. */
  target: Place | 'floating' | null
  /** Where it floats if released now. */
  rect: PanelRect
}

/** The floating rect that keeps the header under the pointer, whatever size the panel had docked. */
function rectUnderPointer(pointer: Point, { start, panel }: { start: Point; panel: PanelRect }, { width, height }: PanelRect): PanelRect {
  const grabbedAt = panel.width > 0 ? (start.x - panel.left) / panel.width : 0.5
  return { left: pointer.x - grabbedAt * width, top: pointer.y - (start.y - panel.top), width, height }
}

/**
 * Moves a panel by dragging its header (or its tab), with pointer events like
 * `useResizablePanel`: a press on the header starts, `pointermove`/`pointerup`
 * on `window` drive the rest. A docked panel previews where it would land,
 * docked or floating. A floating one follows the pointer and previews a place
 * once the pointer reaches it. Escape cancels.
 */
export function usePanelDrag<Place extends string>(options: UsePanelDragOptions<Place>) {
  const [pressed, setPressed] = useState(false)
  const [moving, setMoving] = useState<{ preview: PanelDockPreview<Place> | null } | null>(null)
  const dragRef = useRef<DragState<Place> | null>(null)
  // Read by the window listeners, which live for the whole gesture.
  const latestRef = useRef(options)
  useEffect(() => {
    latestRef.current = options
  })

  useEffect(() => {
    if (!pressed) return
    let frame: number | null = null
    const cancelFrame = () => {
      if (frame !== null) window.cancelAnimationFrame(frame)
      frame = null
    }

    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag) return
      const pointer = { x: event.clientX, y: event.clientY }
      if (drag.target === null && Math.hypot(pointer.x - drag.start.x, pointer.y - drag.start.y) < DRAG_THRESHOLD_PX) return
      const { place, floating } = latestRef.current
      const target = drag.placeAt(pointer)
      const rect = floating.fit(rectUnderPointer(pointer, drag, floating.rect))
      const targetChanged = target !== drag.target
      dragRef.current = { ...drag, target, rect }

      // The panel itself is the preview of where it floats.
      if (place === 'floating') floating.show(rect)
      if (targetChanged) {
        cancelFrame()
        if (target !== 'floating') setMoving({ preview: { place: target, rect: drag.previewRect(target) } })
        else setMoving({ preview: place === 'floating' ? null : { place: target, rect } })
      } else if (target === 'floating' && place !== 'floating' && frame === null) {
        // The outline follows the pointer, at most once per frame.
        frame = window.requestAnimationFrame(() => {
          frame = null
          const latest = dragRef.current
          if (latest) setMoving({ preview: { place: 'floating', rect: latest.rect } })
        })
      }
    }
    const finish = (commit: boolean) => {
      const drag = dragRef.current
      dragRef.current = null
      setPressed(false)
      setMoving(null)
      // A press released before the threshold was a click: nothing moves.
      if (!drag || drag.target === null) return
      const { place, floating, onPlace } = latestRef.current
      if (commit && drag.target === 'floating') {
        floating.place(drag.rect)
      } else if (place === 'floating') {
        // Docked or cancelled: it floats again where it was before this drag.
        floating.show(floating.rect)
      }
      if (commit && drag.target !== place) onPlace(drag.target)
    }
    const handlePointerUp = () => finish(true)
    const handlePointerCancel = () => finish(false)
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      finish(false)
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerCancel)
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      cancelFrame()
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerCancel)
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [pressed])

  const startDrag = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    const control = event.target instanceof Element ? event.target.closest(NON_DRAGGABLE) : null
    // A tab is itself what is dragged; other controls inside the header are not.
    if (control && control !== event.currentTarget) return
    const session = latestRef.current.measure()
    if (!session) return
    // No text selection while dragging the header; a tab still takes focus and its click.
    if (!control) event.preventDefault()
    dragRef.current = { ...session, start: { x: event.clientX, y: event.clientY }, target: null, rect: session.panel }
    setPressed(true)
  }, [])

  return { moving: moving !== null, preview: moving?.preview ?? null, startDrag }
}

interface UsePanelDockDragOptions<Side extends PanelSide> extends Omit<UsePanelDragOptions<Side>, 'measure'> {
  /** Sides the panel can be docked at. */
  sides: readonly Side[]
  /** The area the panel docks around, measured when a drag starts. */
  measureRegion: () => PanelRect | null
  /** The panel itself, measured when a drag starts. */
  measurePanel: () => PanelRect | null
  /** Where the panel would land at `side`, for the preview; `null` when it cannot be told. */
  previewRect: (side: Side) => PanelRect | null
}

/** `usePanelDrag` for a panel docked at the sides of a region: near a side it docks there, elsewhere it floats. */
export function usePanelDockDrag<Side extends PanelSide>({ sides, measureRegion, measurePanel, previewRect, ...options }: UsePanelDockDragOptions<Side>) {
  const { place } = options
  return usePanelDrag<Side>({
    ...options,
    measure: () => {
      const region = measureRegion()
      const panel = measurePanel()
      if (!region || !panel) return null
      return {
        panel,
        placeAt: (point) => placeAt(point, { region, sides, place, panel }),
        previewRect: (side) => previewRect(side) ?? region,
      }
    },
  })
}
