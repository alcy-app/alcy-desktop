import type { PanelDockPreview } from './use-panel-dock-drag'
import './panel-dock.css'

interface PanelDockOverlayProps {
  /** A panel is being dragged by its header. */
  moving: boolean
  preview: PanelDockPreview | null
  /** Name of the place previewed. */
  label: string | null
}

/** While a panel is dragged: where it would land, over a layer that keeps the grabbing cursor. */
export function PanelDockOverlay({ moving, preview, label }: PanelDockOverlayProps) {
  if (!moving) return null
  return (
    <div className="panel-dock-drag-layer" aria-hidden="true">
      {preview && (
        <div className="panel-dock-preview" data-place={preview.place} style={preview.rect}>
          {label}
        </div>
      )}
    </div>
  )
}
