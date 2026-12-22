import type { ReactNode } from 'react'
import './kbd.css'

/** One key of a shortcut, drawn as a keycap. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="ui-kbd">{children}</kbd>
}
