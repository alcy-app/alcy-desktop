import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLanguage } from '../i18n/use-language'
import { ToastContext, type ToastAction, type ToastKind } from './toast-context'
import { AlertIcon, CheckIcon, CloseIcon } from './icons'
import { IconButton } from './IconButton'
import { useFlip } from './motion/use-flip'
import { logger } from '../logging/logger'
import './toast.css'

const SUCCESS_AUTO_DISMISS_MS = 3000
/** Time to read the message and reach the button. */
const ACTION_AUTO_DISMISS_MS = 10000
const LEAVE_ANIMATION_MS = 200

interface ToastMessage {
  id: number
  kind: ToastKind
  text: string
  action?: ToastAction
  /** How many times the same message was shown while on screen. */
  count: number
  leaving: boolean
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  // Synchronous mirror of `toasts`: calls in the same tick (such as an import
  // batch) need to see the toast the previous one created.
  const toastsRef = useRef<ToastMessage[]>([])
  const dismissTimersRef = useRef(new Map<number, number>())
  const nextIdRef = useRef(0)

  const update = useCallback((change: (current: ToastMessage[]) => ToastMessage[]) => {
    toastsRef.current = change(toastsRef.current)
    setToasts(toastsRef.current)
  }, [])

  const dismiss = useCallback(
    (id: number) => {
      window.clearTimeout(dismissTimersRef.current.get(id))
      dismissTimersRef.current.delete(id)
      update((current) => current.map((toast) => (toast.id === id ? { ...toast, leaving: true } : toast)))
      window.setTimeout(() => {
        update((current) => current.filter((toast) => toast.id !== id))
      }, LEAVE_ANIMATION_MS)
    },
    [update],
  )

  const showToast = useCallback(
    (text: string, kind: ToastKind = 'success', action?: ToastAction) => {
      // Every error shown to the user goes to the local log, for diagnosis.
      if (kind === 'error') logger.warn('toast', text)
      // A message still on screen joins the existing toast (with a count)
      // instead of stacking an identical one per occurrence. A toast with an
      // action stays apart: each button acts on its own occurrence.
      const existing = action
        ? undefined
        : toastsRef.current.find((toast) => !toast.leaving && !toast.action && toast.kind === kind && toast.text === text)
      let id: number
      if (existing) {
        id = existing.id
        update((current) => current.map((toast) => (toast.id === id ? { ...toast, count: toast.count + 1 } : toast)))
      } else {
        nextIdRef.current += 1
        id = nextIdRef.current
        update((current) => [...current, { id, kind, text, action, count: 1, leaving: false }])
      }
      if (kind === 'success') {
        window.clearTimeout(dismissTimersRef.current.get(id))
        dismissTimersRef.current.set(
          id,
          window.setTimeout(() => dismiss(id), action ? ACTION_AUTO_DISMISS_MS : SUCCESS_AUTO_DISMISS_MS),
        )
      }
    },
    [dismiss, update],
  )

  const value = useMemo(() => ({ showToast }), [showToast])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  )
}

function ToastViewport({ toasts, onDismiss }: { toasts: ToastMessage[]; onDismiss: (id: number) => void }) {
  const { t } = useLanguage()
  const viewportRef = useRef<HTMLDivElement>(null)
  useFlip(viewportRef, toasts.map((toast) => toast.id).join(), 'bottom')

  return createPortal(
    <div ref={viewportRef} className="ui-toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          data-flip-id={toast.id}
          className={`ui-toast ui-toast--${toast.kind}${toast.leaving ? ' ui-toast--leaving' : ''}`}
          role={toast.kind === 'error' ? 'alert' : 'status'}
        >
          {toast.kind === 'success' ? (
            <CheckIcon size={13} className="ui-toast-icon" />
          ) : (
            <AlertIcon size={13} className="ui-toast-icon" />
          )}
          <span className="ui-toast-text">{toast.text}</span>
          {toast.count > 1 && (
            <span className="ui-toast-count" aria-label={t('toasts.repeatedCount', { count: toast.count })}>
              ×{toast.count}
            </span>
          )}
          {toast.action && (
            <button
              type="button"
              className="ui-toast-action"
              disabled={toast.leaving}
              onClick={() => {
                toast.action?.onSelect()
                onDismiss(toast.id)
              }}
            >
              {toast.action.label}
            </button>
          )}
          <IconButton icon={<CloseIcon size={11} />} label={t('common.dismiss')} onClick={() => onDismiss(toast.id)} />
        </div>
      ))}
    </div>,
    document.body,
  )
}
