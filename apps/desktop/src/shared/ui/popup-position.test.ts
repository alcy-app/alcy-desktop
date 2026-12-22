import { describe, expect, it } from 'vitest'
import { placePopup } from './popup-position'

const viewport = { width: 800, height: 600 }
const anchorAt = (top: number, left = 100) => ({ top, bottom: top + 24, left, right: left + 120 })

describe('placePopup', () => {
  it('opens below the anchor, lined up with its start', () => {
    expect(placePopup(anchorAt(100), { width: 200, height: 150 }, viewport)).toMatchObject({ top: 128, left: 100, above: false })
  })

  it('opens above only when there is more room there', () => {
    expect(placePopup(anchorAt(500), { width: 200, height: 150 }, viewport)).toMatchObject({ top: 346, above: true })
    expect(placePopup(anchorAt(100), { width: 200, height: 900 }, viewport)).toMatchObject({ above: false, maxHeight: 464 })
  })

  it('lines up with the end and stays inside the window', () => {
    expect(placePopup(anchorAt(100, 300), { width: 200, height: 50 }, viewport, { align: 'end' }).left).toBe(220)
    expect(placePopup(anchorAt(100, 750), { width: 200, height: 50 }, viewport).left).toBe(592)
  })
})
