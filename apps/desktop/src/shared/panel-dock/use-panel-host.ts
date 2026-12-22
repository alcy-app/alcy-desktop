import { useEffect, useMemo, useState } from 'react'

export interface PanelHost {
  /** Container for the portal the panel renders into; never changes. */
  element: HTMLDivElement
  /** Moves the panel into `target`; `null` (a ref being cleared) leaves it where it is. */
  attach: (target: HTMLElement | null) => void
}

/**
 * One element a panel renders into (through a portal) for as long as its owner
 * lives, moved between the places the panel can be shown at. React keeps the
 * panel's state because the portal's container never changes; only where that
 * container sits does.
 *
 * Moving a node out of the document resets the scroll of everything inside
 * it, so scroll positions are tracked while it is attached and put back once
 * it lands somewhere else.
 */
export function usePanelHost(className: string): PanelHost {
  const [element] = useState(() => {
    const host = document.createElement('div')
    host.className = className
    return host
  })
  const [scrollPositions] = useState(() => new Map<Element, number>())

  useEffect(() => {
    const remember = (event: Event) => {
      if (event.target instanceof Element) scrollPositions.set(event.target, event.target.scrollTop)
    }
    // Scroll events do not bubble; capturing on the host sees every inner scroller.
    element.addEventListener('scroll', remember, true)
    return () => element.removeEventListener('scroll', remember, true)
  }, [element, scrollPositions])

  return useMemo(
    () => ({
      element,
      attach(target) {
        if (!target || element.parentElement === target) return
        target.appendChild(element)
        for (const [scroller, scrollTop] of scrollPositions) {
          if (!element.contains(scroller)) scrollPositions.delete(scroller)
          else scroller.scrollTo({ top: scrollTop })
        }
      },
    }),
    [element, scrollPositions],
  )
}
