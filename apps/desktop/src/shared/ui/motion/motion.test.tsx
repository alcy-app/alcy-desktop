import { useRef } from 'react'
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useExitMotionRef } from './exit-motion'
import { useFlip } from './use-flip'
import { useSlidingIndicator } from './use-sliding-indicator'

/** jsdom has neither layout nor the Web Animations API: both are stubbed per element. */
const animate = vi.fn<(...args: unknown[]) => unknown>(() => ({ addEventListener: vi.fn(), cancel: vi.fn() }))

function reduceMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches && query.includes('reduce') }))
}

beforeEach(() => {
  animate.mockClear()
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate })
  // Items are laid out in a row, 100px wide each.
  const index = (element: HTMLElement) => [...(element.parentElement?.children ?? [])].indexOf(element)
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) { return index(this) * 100 })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20)
  reduceMotion(false)
})

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'animate')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const settle = () => new Promise<void>((resolve) => { queueMicrotask(resolve) })

describe('useExitMotionRef', () => {
  function Overlay({ open, enabled }: { open: boolean; enabled?: boolean }) {
    const ref = useExitMotionRef<HTMLDivElement>(undefined, enabled)
    return <main>{open && <div ref={ref} id="menu" role="menu">Items</div>}</main>
  }

  it('leaves an inert copy to fade out after the overlay is gone', async () => {
    const { container, rerender } = render(<Overlay open />)
    rerender(<Overlay open={false} />)
    await settle()
    const copy = container.querySelector('main > div')
    expect(copy).toHaveAttribute('aria-hidden', 'true')
    expect(copy).not.toHaveAttribute('role')
    expect(copy).not.toHaveAttribute('id')
    expect(animate).toHaveBeenCalledOnce()
  })

  it.each([
    ['with reduced motion', () => reduceMotion(true), true],
    ['when the surface asks for none', () => {}, false],
  ])('just removes the overlay %s', async (_name, arrange, enabled) => {
    arrange()
    const { container, rerender } = render(<Overlay open enabled={enabled} />)
    rerender(<Overlay open={false} enabled={enabled} />)
    await settle()
    expect(container.querySelector('main')).toBeEmptyDOMElement()
    expect(animate).not.toHaveBeenCalled()
  })
})

describe('useSlidingIndicator', () => {
  function Tabs({ active }: { active: string }) {
    const ref = useRef<HTMLDivElement>(null)
    useSlidingIndicator(ref, active, { activeSelector: '[data-on]', pseudoElement: '::after' })
    return <div ref={ref}>{['a', 'b', 'c'].map((id) => <i key={id} data-on={id === active || undefined} />)}</div>
  }

  it('starts from the previous item, on the pseudo-element', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0)
    const { rerender } = render(<Tabs active="a" />)
    expect(animate).not.toHaveBeenCalled()
    now.mockReturnValue(1000)
    rerender(<Tabs active="c" />)
    expect(animate).toHaveBeenCalledExactlyOnceWith(
      [expect.objectContaining({ transform: 'translate(-200px, 0px) scale(1, 1)' }), expect.objectContaining({ transform: 'none' })],
      expect.objectContaining({ pseudoElement: '::after' }),
    )
  })

  it('skips changes that come faster than the movement', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0)
    const { rerender } = render(<Tabs active="a" />)
    now.mockReturnValue(40)
    rerender(<Tabs active="b" />)
    expect(animate).not.toHaveBeenCalled()
  })
})

describe('useFlip', () => {
  function Row({ ids }: { ids: string[] }) {
    const ref = useRef<HTMLDivElement>(null)
    useFlip(ref, ids.join())
    return <div ref={ref}>{ids.map((id) => <i key={id} data-flip-id={id} />)}</div>
  }

  it('moves only the items that changed place', () => {
    const { rerender } = render(<Row ids={['a', 'b', 'c']} />)
    rerender(<Row ids={['a', 'c']} />)
    expect(animate).toHaveBeenCalledExactlyOnceWith(
      [{ transform: 'translate(100px, 0px)' }, { transform: 'none' }],
      expect.anything(),
    )
  })

  it('stays still with reduced motion', () => {
    reduceMotion(true)
    const { rerender } = render(<Row ids={['a', 'b']} />)
    rerender(<Row ids={['b', 'a']} />)
    expect(animate).not.toHaveBeenCalled()
  })
})
