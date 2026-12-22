import type { PointerEvent } from 'react'
import { RESIZE_EDGES, type ResizeEdge } from './panel-geometry'
import './panel-dock.css'

/** Edges and corners that resize a floating panel; goes inside its `.floating-panel` element. */
export function FloatingPanelHandles({ onResizeStart }: { onResizeStart: (edge: ResizeEdge, event: PointerEvent) => void }) {
  return RESIZE_EDGES.map((edge) => (
    <div
      key={edge}
      className={`floating-panel-handle floating-panel-handle--${edge}`}
      aria-hidden="true"
      onPointerDown={(event) => onResizeStart(edge, event)}
    />
  ))
}
