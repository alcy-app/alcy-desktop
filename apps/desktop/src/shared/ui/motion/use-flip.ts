import { useLayoutEffect, useRef, type RefObject } from 'react'
import { canAnimate, MOTION } from './motion'

/**
 * Moves items from their old place to the new one when `order` changes. Items
 * are the descendants with `data-flip-id`; positions are relative to the
 * container, so scrolling and window moves do not count as movement. Use
 * `anchor: 'bottom'` for a container that grows upwards.
 */
export function useFlip(containerRef: RefObject<HTMLElement | null>, order: string, anchor: 'top' | 'bottom' = 'top') {
  const frameWidth = useRef<number | null>(null)
  const positions = useRef(new Map<string, { left: number; top: number }>())

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    // Resizing moves everything without reordering: the stored places are stale then.
    const width = container.parentElement?.clientWidth ?? 0
    const resized = frameWidth.current !== width
    frameWidth.current = width
    const next = new Map<string, { left: number; top: number }>()
    const moves: Array<() => void> = []
    const originTop = anchor === 'bottom' ? container.offsetHeight : 0
    for (const item of container.querySelectorAll<HTMLElement>('[data-flip-id]')) {
      const id = item.dataset.flipId ?? ''
      const place = { left: item.offsetLeft, top: item.offsetTop - originTop }
      next.set(id, place)
      const before = positions.current.get(id)
      if (!before || resized || (before.left === place.left && before.top === place.top) || !canAnimate(item)) continue
      const from = `translate(${before.left - place.left}px, ${before.top - place.top}px)`
      moves.push(() => {
        item.animate([{ transform: from }, { transform: 'none' }], { duration: MOTION.moveMs, easing: MOTION.easing })
      })
    }
    positions.current = next
    // Reads first, then writes: one layout pass for the whole list.
    for (const move of moves) move()
  }, [containerRef, order, anchor])
}
