import { useCallback, type RefObject } from 'react'
import { canAnimate, MOTION } from './motion'

/** Larger surfaces vanish at once: copying them would cost more than the fade is worth. */
const MAX_NODES = 600

/**
 * Fades out a copy of `element` as React removes the original. The surface is
 * really gone at that point, so focus, state and tests see an immediate close
 * and reopening never waits for the exit.
 */
function fadeOutCopy(element: HTMLElement): void {
  const parent = element.parentElement
  if (!parent || !canAnimate(element) || element.getElementsByTagName('*').length > MAX_NODES) return

  const copy = element.cloneNode(true) as HTMLElement
  const { scrollTop } = element
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  copy.removeAttribute('role')
  copy.removeAttribute('id')
  for (const node of copy.querySelectorAll('[id]')) node.removeAttribute('id')
  copy.style.animation = 'none'
  copy.style.pointerEvents = 'none'

  queueMicrotask(() => {
    // Still attached: only the ref changed hands (StrictMode does this on mount).
    if (element.isConnected || !parent.isConnected) return
    parent.append(copy)
    copy.scrollTop = scrollTop
    const animation = copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOTION.exitMs, easing: 'ease-in', fill: 'forwards' })
    const remove = () => copy.remove()
    animation.addEventListener('finish', remove)
    animation.addEventListener('cancel', remove)
  })
}

function assign<T>(ref: RefObject<T | null>, value: T | null) {
  ref.current = value
}

/** Ref for an overlay that should fade out when it unmounts; also fills `ref`. */
export function useExitMotionRef<T extends HTMLElement>(ref?: RefObject<T | null>, enabled = true) {
  return useCallback(
    (element: T | null) => {
      if (ref) assign(ref, element)
      if (!element) return
      return () => {
        if (ref) assign(ref, null)
        if (enabled) fadeOutCopy(element)
      }
    },
    [ref, enabled],
  )
}
