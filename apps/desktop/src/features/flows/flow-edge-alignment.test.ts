import { describe, expect, it } from 'vitest'
import type { NodeChange } from '@xyflow/react'
import { alignDraggedNodes, trackDragging } from './flow-edge-alignment'
import type { MeasuredFlowNode } from './flow-edge-alignment'

const node = (x: number, y: number, source: { id?: string | null; y: number }[], target: { y: number }[] = [{ y: 16 }]): MeasuredFlowNode =>
  ({ internals: { positionAbsolute: { x, y }, handleBounds: { source: source.map((handle) => ({ ...handle, height: 8 })), target: target.map((handle) => ({ ...handle, id: null, height: 8 })) } } })

// Start: centred handle 28px down. Request: input in the header (20px), outputs per row.
const nodes: Record<string, MeasuredFlowNode> = {
  start: node(0, 0, [{ id: null, y: 24 }], []),
  request: node(400, 0, [{ id: 'success', y: 89 }, { id: 'failure', y: 113 }]),
  after: node(800, 0, [{ id: null, y: 16 }]),
}
const edges = [{ source: 'start', target: 'request' }, { source: 'request', target: 'after', sourceHandle: 'success' }]
const drag = (id: string, x: number, y: number): NodeChange[] => [{ type: 'position', id, position: { x, y }, dragging: true }]
const measured = (overrides: Record<string, MeasuredFlowNode> = {}) => (id: string) => overrides[id] ?? nodes[id]

describe('alignDraggedNodes', () => {
  it('pulls a dragged block onto the line of the block feeding it', () => {
    // The request's input (20) sits 8px above the start handle (28) when both blocks are on the grid.
    expect(alignDraggedNodes(drag('request', 400, 0), edges.slice(0, 1), measured())).toEqual(drag('request', 400, 8))
  })

  it('aligns the dragged source with the block it feeds through the edge handle', () => {
    // Success output at 93 vs. the next input at 20: 73px apart, so a drag to y=-80 is 7px off.
    expect(alignDraggedNodes(drag('request', 400, -80), edges.slice(1), measured())).toEqual(drag('request', 400, -73))
  })

  it('leaves the drag alone when no wired handle is within reach', () => {
    const changes = drag('request', 400, 40)
    expect(alignDraggedNodes(changes, edges, measured())).toBe(changes)
  })

  it('ignores backward connectors and edges inside the dragged group', () => {
    const changes = drag('request', -400, 0)
    expect(alignDraggedNodes(changes, edges.slice(0, 1), measured())).toBe(changes)
    const group: NodeChange[] = [...drag('start', 0, 0), ...drag('request', 400, 0)]
    expect(alignDraggedNodes(group, edges.slice(0, 1), measured())).toBe(group)
  })

  it('keeps the alignment when the drag ends', () => {
    const dragging = new Set<string>()
    trackDragging(dragging, drag('request', 400, 0))
    const release: NodeChange[] = [{ type: 'position', id: 'request', position: { x: 400, y: 0 }, dragging: false }]
    expect(alignDraggedNodes(release, edges.slice(0, 1), measured(), dragging)).toEqual([{ type: 'position', id: 'request', position: { x: 400, y: 8 }, dragging: false }])
    trackDragging(dragging, release)
    expect(dragging.size).toBe(0)
  })

  it('keeps changes that are not drags untouched', () => {
    const changes: NodeChange[] = [{ type: 'position', id: 'request', position: { x: 400, y: 0 }, dragging: false }, { type: 'select', id: 'start', selected: true }]
    expect(alignDraggedNodes(changes, edges, measured())).toBe(changes)
  })
})
