import type { NodeChange, XYPosition } from '@xyflow/react'
import { FLOW_GEOMETRY } from './flow-geometry'

type MeasuredHandle = { id?: string | null; y: number; height: number }
/** The slice of React Flow's internal node this needs: where it sits and where its measured handles are. */
export type MeasuredFlowNode = { internals: { positionAbsolute: XYPosition; handleBounds?: { source?: MeasuredHandle[] | null; target?: MeasuredHandle[] | null } } }
type EdgeEnds = { source: string; target: string; sourceHandle?: string | null }

function handleCenterY(node: MeasuredFlowNode | undefined, type: 'source' | 'target', handleId: string | null | undefined) {
  const handle = node?.internals.handleBounds?.[type]?.find((candidate) => (candidate.id ?? null) === (handleId ?? null))
  return handle ? handle.y + handle.height / 2 : undefined
}

/**
 * Pull dragged blocks onto the line of a block they are wired to. Handles sit at different heights on each kind of
 * block (header, centred start, one row per output) and none of them is a multiple of the grid, so grid snapping
 * alone can never line two handles up and the connector would always keep a small bend.
 */
export function alignDraggedNodes<C extends NodeChange>(changes: C[], edges: EdgeEnds[], measured: (id: string) => MeasuredFlowNode | undefined, draggingIds: ReadonlySet<string> = new Set(), tolerance = FLOW_GEOMETRY.grid / 2): C[] {
  // The change that ends a drag (`dragging: false`) carries React Flow's own grid-snapped position, so it must be
  // aligned too or the block jumps back on release. Keyboard moves never started a drag and stay free.
  const isDragMove = (change: C) => change.type === 'position' && change.position !== undefined && (change.dragging === true || draggingIds.has(change.id))
  const dragged = new Map<string, XYPosition>()
  for (const change of changes) if (change.type === 'position' && change.position && isDragMove(change)) dragged.set(change.id, change.position)
  if (!dragged.size) return changes

  let best: number | undefined
  for (const edge of edges) {
    const sourceDragged = dragged.get(edge.source), targetDragged = dragged.get(edge.target)
    // Only edges leaving the dragged group matter: an edge inside it keeps its shape while the group moves.
    if (Boolean(sourceDragged) === Boolean(targetDragged)) continue
    const source = measured(edge.source), target = measured(edge.target)
    const sourceOffset = handleCenterY(source, 'source', edge.sourceHandle), targetOffset = handleCenterY(target, 'target', null)
    if (!source || !target || sourceOffset === undefined || targetOffset === undefined) continue
    const sourcePosition = sourceDragged ?? source.internals.positionAbsolute, targetPosition = targetDragged ?? target.internals.positionAbsolute
    // A connector that runs backwards is routed around the blocks, so lining its ends up would not straighten it.
    if (targetPosition.x <= sourcePosition.x) continue
    const gap = (targetPosition.y + targetOffset) - (sourcePosition.y + sourceOffset)
    const shift = sourceDragged ? gap : -gap
    if (Math.abs(shift) <= tolerance && (best === undefined || Math.abs(shift) < Math.abs(best))) best = shift
  }
  if (!best) return changes
  const shift = best
  return changes.map((change) => change.type === 'position' && change.position && isDragMove(change) ? { ...change, position: { x: change.position.x, y: change.position.y + shift } } : change)
}

/** Track which blocks are mid-drag, so the change that ends the drag can be told apart from a keyboard move. */
export function trackDragging(draggingIds: Set<string>, changes: NodeChange[]) {
  for (const change of changes) {
    if (change.type !== 'position') continue
    if (change.dragging) draggingIds.add(change.id)
    else draggingIds.delete(change.id)
  }
}
