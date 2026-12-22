/** A rect in viewport coordinates. */
export interface PanelRect {
  left: number
  top: number
  width: number
  height: number
}

export interface PanelSize {
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

/** Side of the workbench a panel can be docked at. */
export type PanelSide = 'right' | 'left' | 'bottom'
/** Docked at a side, or floating over the workbench. */
export type PanelPlace<Side extends PanelSide = PanelSide> = Side | 'floating'

/** Edges and corners a floating panel is resized by. */
export const RESIZE_EDGES = ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se'] as const
export type ResizeEdge = (typeof RESIZE_EDGES)[number]

/** Share of the region, from each side, where dropping a docked panel docks it; past it, it floats. */
const DOCK_ZONE_FRACTION = 0.25
/** A floating panel is often parked next to a side, so it only docks with the pointer right at it. */
export const FLOATING_SNAP_PX = 28
/** How far out of its own place a docked panel is dragged before going anywhere else. */
export const TEAR_OFF_PX = 24

/** Whether `point` is in `rect`, or no further than `margin` from it. */
export function rectContains(rect: PanelRect, point: Point, margin = 0): boolean {
  return (
    point.x >= rect.left - margin &&
    point.x <= rect.left + rect.width + margin &&
    point.y >= rect.top - margin &&
    point.y <= rect.top + rect.height + margin
  )
}

interface PlaceAtOptions<Side extends PanelSide> {
  /** The area the panel docks around. */
  region: PanelRect
  sides: readonly Side[]
  /** Where the panel is now, and the rect it takes there. */
  place: PanelPlace<Side>
  panel: PanelRect
}

/** Where the panel would land if dropped at `point`. */
export function placeAt<Side extends PanelSide>(point: Point, { region, sides, place, panel }: PlaceAtOptions<Side>): PanelPlace<Side> {
  if (place !== 'floating' && rectContains(panel, point, TEAR_OFF_PX)) return place
  const distances: Record<PanelSide, number> = {
    right: region.left + region.width - point.x,
    left: point.x - region.left,
    bottom: region.top + region.height - point.y,
  }
  let nearest: Side | null = null
  for (const side of sides) {
    const distance = distances[side]
    const reached =
      place === 'floating'
        ? Math.abs(distance) <= FLOATING_SNAP_PX
        : distance <= (side === 'bottom' ? region.height : region.width) * DOCK_ZONE_FRACTION
    if (reached && (nearest === null || distance < distances[nearest])) nearest = side
  }
  return nearest ?? 'floating'
}

/** The smallest rect holding every laid-out rect given; hidden elements (no size) are left out. */
export function unionRect(rects: ReadonlyArray<Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'> | null | undefined>): PanelRect | null {
  const laidOut = rects.filter((rect): rect is NonNullable<typeof rect> => !!rect && (rect.width > 0 || rect.height > 0))
  if (laidOut.length === 0) return null
  const left = Math.min(...laidOut.map((rect) => rect.left))
  const top = Math.min(...laidOut.map((rect) => rect.top))
  const right = Math.max(...laidOut.map((rect) => rect.right))
  const bottom = Math.max(...laidOut.map((rect) => rect.bottom))
  return { left, top, width: right - left, height: bottom - top }
}

/** Where the panel would sit in `region` when docked at `side`, sized `size` across it. */
export function dockPreviewRect(side: PanelSide, region: PanelRect, size: number): PanelRect {
  if (side === 'bottom') {
    const height = Math.min(size, region.height)
    return { left: region.left, top: region.top + region.height - height, width: region.width, height }
  }
  const width = Math.min(size, region.width)
  return { left: side === 'left' ? region.left : region.left + region.width - width, top: region.top, width, height: region.height }
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

/** `rect` no smaller than `min` and entirely inside `bounds`; bounds smaller than `min` win. */
export function fitRect(rect: PanelRect, bounds: PanelRect, min: PanelSize): PanelRect {
  const width = Math.min(Math.max(rect.width, min.width), bounds.width)
  const height = Math.min(Math.max(rect.height, min.height), bounds.height)
  return {
    left: clamp(rect.left, bounds.left, bounds.left + bounds.width - width),
    top: clamp(rect.top, bounds.top, bounds.top + bounds.height - height),
    width,
    height,
  }
}

/** `rect` with `edge` moved by `delta`; the opposite edge stays where it is. */
export function resizeRect(rect: PanelRect, edge: ResizeEdge, delta: Point, bounds: PanelRect, min: PanelSize): PanelRect {
  let { left, top } = rect
  let right = left + rect.width
  let bottom = top + rect.height
  if (edge.includes('w')) left = clamp(left + delta.x, bounds.left, right - min.width)
  if (edge.includes('e')) right = clamp(right + delta.x, left + min.width, bounds.left + bounds.width)
  if (edge.includes('n')) top = clamp(top + delta.y, bounds.top, bottom - min.height)
  if (edge.includes('s')) bottom = clamp(bottom + delta.y, top + min.height, bounds.top + bounds.height)
  return fitRect({ left, top, width: right - left, height: bottom - top }, bounds, min)
}
