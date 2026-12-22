import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../../../shared/i18n/LanguageProvider'
import { RestScreen } from './RestScreen'

const noop = () => {}

function renderScreen() {
  const view = render(
    <LanguageProvider>
      <RestScreen onAddGraphqlRequest={noop} onAddRestRequest={noop} onAddGrpcRequest={noop} onAddWebSocketRequest={noop} />
    </LanguageProvider>,
  )
  return { ...view, icon: view.container.querySelector<HTMLElement>('.rw-rest-screen-icon')! }
}

const runaway = () => document.querySelector<HTMLElement>('.rw-alcy-escape')
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

/** Horizontal position, read from the inline transform. */
const positionX = () => Number(/translate\((-?[\d.]+)px/.exec(runaway()!.style.transform)![1])

function pull(icon: HTMLElement, to: { x: number; y: number }) {
  fireEvent.pointerDown(icon, { button: 0, pointerId: 1, clientX: 10, clientY: 10 })
  fireEvent.pointerMove(window, { pointerId: 1, clientX: to.x, clientY: to.y })
}

describe('RestScreen easter egg', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // jsdom has no Web Animations API, which is how `canAnimate` tells the two apart.
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: vi.fn() })
  })

  afterEach(() => {
    fireEvent.pointerUp(window, { pointerId: 1 })
    vi.advanceTimersByTime(60_000)
    Reflect.deleteProperty(Element.prototype, 'animate')
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('ignores a click on Alcy', () => {
    const { icon } = renderScreen()
    pull(icon, { x: 12, y: 11 })
    fireEvent.pointerUp(window, { pointerId: 1 })
    advance(100)
    expect(runaway()).toBeNull()
    expect(icon).not.toHaveAttribute('data-away')
  })

  it('follows the pointer while held, with its four legs kicking', () => {
    const { icon } = renderScreen()
    pull(icon, { x: 300, y: 200 })
    expect(icon).toHaveAttribute('data-away')
    advance(1_000)
    expect(positionX()).toBeCloseTo(290, 0)
    const legs = () => [...runaway()!.querySelectorAll('g')].map((leg) => leg.getAttribute('transform'))
    const before = legs()
    expect(before).toHaveLength(4)
    advance(100)
    expect(legs()).not.toEqual(before)
    // Still in hand, however long it takes.
    advance(20_000)
    expect(positionX()).toBeCloseTo(290, 0)
  })

  it.each([
    ['left', 400, -1],
    ['right', 700, 1],
  ])('runs out through the nearest side once released: %s', (_side, x, direction) => {
    const { icon } = renderScreen()
    pull(icon, { x, y: 200 })
    advance(1_000)
    fireEvent.pointerUp(window, { pointerId: 1 })
    advance(1_700)
    const early = positionX()
    advance(200)
    // Running, not strolling.
    expect((positionX() - early) * direction).toBeGreaterThan(50)
    advance(20_000)
    expect(runaway()).toBeNull()
    expect(icon).not.toHaveAttribute('data-away')
  })

  it('keeps running after the screen is gone', () => {
    const { icon, unmount } = renderScreen()
    pull(icon, { x: 300, y: 200 })
    advance(200)
    unmount()
    fireEvent.pointerUp(window, { pointerId: 1 })
    advance(1_000)
    expect(runaway()).not.toBeNull()
    advance(20_000)
    expect(runaway()).toBeNull()
  })

  it('stays put with reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }))
    const { icon } = renderScreen()
    pull(icon, { x: 300, y: 200 })
    expect(runaway()).toBeNull()
    expect(icon).not.toHaveAttribute('data-away')
  })
})
