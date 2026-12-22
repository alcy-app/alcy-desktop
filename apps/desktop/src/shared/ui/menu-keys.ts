import type { KeyboardEvent } from 'react'

/** Arrow, Home and End navigation between the enabled items of a menu, wrapping at the ends. */
export function moveMenuFocus(event: KeyboardEvent<HTMLElement>) {
  // Fields inside a menu keep their own arrows.
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
  if (items.length === 0) return
  event.preventDefault()
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  let next = event.key === 'End' ? items.length - 1 : 0
  if (current >= 0 && event.key === 'ArrowDown') next = (current + 1) % items.length
  if (event.key === 'ArrowUp') next = current <= 0 ? items.length - 1 : current - 1
  items[next].focus()
}
