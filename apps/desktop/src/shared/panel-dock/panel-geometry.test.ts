import { describe, expect, it } from 'vitest'
import { dockPreviewRect, placeAt, unionRect, type PanelSide } from './panel-geometry'

const REGION = { left: 100, top: 50, width: 800, height: 600 }
const SIDES: PanelSide[] = ['right', 'left', 'bottom']

describe('placeAt', () => {
  const docked = { region: REGION, sides: SIDES, place: 'right' as const, panel: dockPreviewRect('right', REGION, 200) }
  const floating = { region: REGION, sides: SIDES, place: 'floating' as const, panel: { left: 300, top: 100, width: 300, height: 300 } }

  it('takes a docked panel to the nearest side in reach, or lets it float', () => {
    expect(placeAt({ x: 120, y: 300 }, docked)).toBe('left')
    expect(placeAt({ x: 500, y: 630 }, docked)).toBe('bottom')
    expect(placeAt({ x: 500, y: 300 }, docked)).toBe('floating')
    expect(placeAt({ x: 690, y: 300 }, docked)).toBe('right')
  })

  it('docks a floating panel only right at a side', () => {
    expect(placeAt({ x: 850, y: 300 }, floating)).toBe('floating')
    expect(placeAt({ x: 890, y: 300 }, floating)).toBe('right')
    expect(placeAt({ x: 500, y: 640 }, floating)).toBe('bottom')
    // Past the bottom of the region (over the bottom panel) it keeps floating.
    expect(placeAt({ x: 500, y: 750 }, floating)).toBe('floating')
  })

  it('offers only the sides the panel has', () => {
    expect(placeAt({ x: 890, y: 300 }, { ...floating, sides: ['bottom'] })).toBe('floating')
  })
})

describe('dockPreviewRect', () => {
  it('places the panel along the chosen side, never larger than the region', () => {
    expect(dockPreviewRect('right', REGION, 380)).toEqual({ left: 520, top: 50, width: 380, height: 600 })
    expect(dockPreviewRect('left', REGION, 380)).toEqual({ left: 100, top: 50, width: 380, height: 600 })
    expect(dockPreviewRect('bottom', REGION, 320)).toEqual({ left: 100, top: 330, width: 800, height: 320 })
    expect(dockPreviewRect('bottom', REGION, 9_000).height).toBe(600)
  })
})

describe('unionRect', () => {
  it('spans the laid-out rects and leaves hidden ones out', () => {
    const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height })
    expect(unionRect([rect(0, 40, 300, 600), rect(300, 40, 500, 400), rect(0, 0, 0, 0), null])).toEqual({ left: 0, top: 40, width: 800, height: 600 })
    expect(unionRect([rect(0, 0, 0, 0)])).toBeNull()
  })
})
