/**
 * Motion helpers over the Web Animations API. They only move `transform` and
 * `opacity`, never delay a state change, and do nothing when the user asks for
 * reduced motion or the environment cannot animate (jsdom).
 */

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/** Same values as `--duration-*` and `--ease-out`: keyframes cannot read tokens everywhere. */
export const MOTION = {
  exitMs: 90,
  moveMs: 160,
  easing: 'cubic-bezier(0.25, 1, 0.5, 1)',
} as const

export function canAnimate(element: Element): boolean {
  if (typeof element.animate !== 'function') return false
  return typeof window.matchMedia !== 'function' || !window.matchMedia(REDUCED_MOTION_QUERY).matches
}
