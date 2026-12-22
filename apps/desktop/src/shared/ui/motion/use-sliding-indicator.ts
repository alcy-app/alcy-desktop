import { useLayoutEffect, useRef, type RefObject } from 'react'
import { canAnimate, MOTION } from './motion'

interface SlidingIndicatorOptions {
  /** Finds the active item inside the container. */
  activeSelector: string
  /** Pseudo-element that draws the indicator on the active item. */
  pseudoElement: '::before' | '::after'
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

function boxOf(element: HTMLElement): Box {
  return { left: element.offsetLeft, top: element.offsetTop, width: element.offsetWidth, height: element.offsetHeight }
}

/**
 * Slides the active indicator from the previous item to the new one. The
 * indicator is a pseudo-element of the active item, so at rest it needs no
 * measuring: it follows resizes, scrolling and reordering by itself.
 *
 * Changes that come faster than the animation (holding an arrow or Ctrl+Tab)
 * skip it, so the indicator never trails the selection.
 */
export function useSlidingIndicator(
  containerRef: RefObject<HTMLElement | null>,
  activeId: string | null,
  { activeSelector, pseudoElement }: SlidingIndicatorOptions,
) {
  const previous = useRef<{ id: string | null; element: HTMLElement; box: Box; at: number } | null>(null)
  const running = useRef<Animation | null>(null)

  useLayoutEffect(() => {
    const active = containerRef.current?.querySelector<HTMLElement>(activeSelector)
    if (!active) {
      previous.current = null
      return
    }
    const from = previous.current
    const box = boxOf(active)
    const now = performance.now()
    previous.current = { id: activeId, element: active, box, at: now }
    if (!from || from.id === activeId || now - from.at < MOTION.moveMs || !canAnimate(active)) return
    // The layout may have changed since; the stored box is for an item that is gone.
    const start = from.element.isConnected ? boxOf(from.element) : from.box
    if (box.width === 0 || box.height === 0 || start.width === 0 || start.height === 0) return

    const dx = start.left + start.width / 2 - (box.left + box.width / 2)
    const dy = start.top + start.height / 2 - (box.top + box.height / 2)
    const scale = `scale(${start.width / box.width}, ${start.height / box.height})`
    running.current?.cancel()
    running.current = active.animate(
      [{ transform: `translate(${dx}px, ${dy}px) ${scale}`, opacity: 1 }, { transform: 'none', opacity: 1 }],
      { duration: MOTION.moveMs, easing: MOTION.easing, pseudoElement },
    )
  }, [containerRef, activeId, activeSelector, pseudoElement])
}
