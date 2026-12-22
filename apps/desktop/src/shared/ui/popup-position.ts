export interface PopupRect {
  top: number
  bottom: number
  left: number
  right: number
}

interface PopupSize {
  width: number
  height: number
}

interface PlaceOptions {
  /** Anchor edge the popup lines up with. */
  align?: 'start' | 'end'
  gap?: number
}

const VIEWPORT_MARGIN_PX = 8

/** Places a popup below its anchor, above it when only there it fits, and always inside the viewport. */
export function placePopup(anchor: PopupRect, popup: PopupSize, viewport: PopupSize, { align = 'start', gap = 4 }: PlaceOptions = {}) {
  const spaceBelow = viewport.height - VIEWPORT_MARGIN_PX - anchor.bottom - gap
  const spaceAbove = anchor.top - VIEWPORT_MARGIN_PX - gap
  const above = popup.height > spaceBelow && spaceAbove > spaceBelow
  const maxHeight = Math.max(0, above ? spaceAbove : spaceBelow)
  const height = Math.min(popup.height, maxHeight)
  const clamp = (value: number, size: number, limit: number) =>
    Math.max(VIEWPORT_MARGIN_PX, Math.min(value, limit - VIEWPORT_MARGIN_PX - size))
  return {
    top: clamp(above ? anchor.top - gap - height : anchor.bottom + gap, height, viewport.height),
    left: clamp(align === 'start' ? anchor.left : anchor.right - popup.width, popup.width, viewport.width),
    maxHeight,
    above,
  }
}
