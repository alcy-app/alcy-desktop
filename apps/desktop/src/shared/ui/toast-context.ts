import { createContext } from 'react'

export type ToastKind = 'success' | 'error'

/** A button in the toast, such as an undo. Choosing it closes the toast. */
export interface ToastAction {
  label: string
  onSelect: () => void
}

export interface ToastContextValue {
  /** Success closes by itself after a few seconds, later when it has an action; an error stays until dismissed. */
  showToast: (text: string, kind?: ToastKind, action?: ToastAction) => void
}

export const ToastContext = createContext<ToastContextValue | null>(null)
