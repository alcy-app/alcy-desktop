import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { placeAt, type PanelPlace, type PanelRect, type PanelSide, type Point } from './panel-geometry'
import type { FloatingPanel } from './use-floating-panel'

const DRAG_THRESHOLD_PX = 4

/** Header parts that keep their own pointer behavior instead of starting a drag. */
const NON_DRAGGABLE = 'button, a, input, textarea, select, [role="dialog"], [role="menu"]'

export interface PanelDockPreview<Side extends PanelSide = PanelSide> {
  place: PanelPlace<Side>
  rect: PanelRect
}

interface UsePanelDockDragOptions<Side extends PanelSide> {
  place: PanelPlace<Side>
  /** Sides the panel can be docked at. */
  sides: readonly Side[]
  /** The area the panel docks around, measured when a drag starts. */
  measureRegion: () => PanelRect | null
  /** The panel itself, measured when a drag starts. */
  measurePanel: () => PanelRect | null
  /** Where the panel would land at `side`, for the preview; `null` when it cannot be told. */
  previewRect: (side: Side) => PanelRect | null
  floating: Pick<FloatingPanel, 'rect' | 'fit' | 'show' | 'place'>
  onPlace: (place: PanelPlace<Side>) => void
}

interface DragState<Side extends PanelSide> {
  start: Point
  region: PanelRect
  panel: PanelRect
  /** Where the panel lands if released now; `null` until the drag passes the threshold. */
  target: PanelPlace<Side> | null
  /** Where it floats if released now. */
  rect: PanelRect
}

/** The floating rect that keeps the header under the pointer, whatever size the panel had docked. */
function rectUnderPointer(pointer: Point, { start, panel }: Pick<DragState<PanelSide>, 'start' | 'panel'>, { width, height }: PanelRect): PanelRect {
  const grabbedAt = panel.width > 0 ? (start.x - panel.left) / panel.width : 0.5
  return { left: pointer.x - grabbedAt * width, top: pointer.y - (start.y - panel.top), width, height }
}

/**
 * Moves a panel by dragging its header, with pointer events like
 * `useResizablePanel`: a press on the header starts, `pointermove`/`pointerup`
 * on `window` drive the rest. A docked panel previews where it would land: at a
 * side when near it, floating elsewhere. A floating one follows the pointer and
 * previews a side once the pointer reaches it. Escape cancels.
 */
export function usePanelDockDrag<Side extends PanelSide>(options: UsePanelDockDragOptions<Side>) {
  const { measureRegion, measurePanel } = options
  const [pressed, setPressed] = useState(false)
  const [moving, setMoving] = useState<{ preview: PanelDockPreview<Side> | null } | null>(null)
  const dragRef = useRef<DragState<Side> | null>(null)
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
      const { place, sides, floating, previewRect } = latestRef.current
      const target = placeAt(pointer, { region: drag.region, sides, place, panel: drag.panel })
      const rect = floating.fit(rectUnderPointer(pointer, drag, floating.rect))
      const targetChanged = target !== drag.target
      dragRef.current = { ...drag, target, rect }

      // The panel itself is the preview of where it floats.
      if (place === 'floating') floating.show(rect)
      if (targetChanged) {
        cancelFrame()
        if (target !== 'floating') setMoving({ preview: { place: target, rect: previewRect(target) ?? drag.region } })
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

  const startDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      if (event.target instanceof Element && event.target.closest(NON_DRAGGABLE)) return
      const region = measureRegion()
      const panel = measurePanel()
      if (!region || !panel) return
      // No text selection while dragging the header.
      event.preventDefault()
      dragRef.current = { start: { x: event.clientX, y: event.clientY }, region, panel, target: null, rect: panel }
      setPressed(true)
    },
    [measureRegion, measurePanel],
  )

  return { moving: moving !== null, preview: moving?.preview ?? null, startDrag }
}
