import type { ReactNode } from 'react'
import { WindowControls } from './WindowControls'
import './title-bar.css'

interface TitleBarProps {
  children?: ReactNode
  className?: string
}

/** Single draggable bar that merges the window title bar (no native decoration,
 * `decorations: false`) with the app header. `children` is what each screen puts
 * there (brand, menus, actions); the window controls stay fixed on the right. */
export function TitleBar({ children, className }: TitleBarProps) {
  const classes = ['app-titlebar', className].filter(Boolean).join(' ')
  return (
    <div className={classes} data-tauri-drag-region>
      <div className="app-titlebar-content" data-tauri-drag-region>
        {children}
      </div>
      <WindowControls />
    </div>
  )
}
