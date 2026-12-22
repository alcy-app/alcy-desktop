import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useExitMotionRef } from '../../../shared/ui/motion/exit-motion'

const CARD_GAP_PX = 6
const CARD_WIDTH_PX = 280
const VIEWPORT_MARGIN_PX = 8

interface SummaryHoverCardProps {
  label: string
  className: string
  /** What stays in the summary; the card opens below it on hover or focus. */
  trigger: ReactNode
  children: ReactNode
}

/** Item of the response summary with details on hover or focus. The card lives in a portal, so the panel does not clip it. */
export function SummaryHoverCard({ label, className, trigger, children }: SummaryHoverCardProps) {
  const cardId = useId()
  const cardRef = useRef<HTMLDivElement>(null)
  const exitRef = useExitMotionRef(cardRef)
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

  const open = (target: HTMLElement) => {
    const rect = target.getBoundingClientRect()
    const left = Math.min(rect.left, window.innerWidth - CARD_WIDTH_PX - VIEWPORT_MARGIN_PX)
    setPosition({ left: Math.max(left, VIEWPORT_MARGIN_PX), top: rect.bottom + CARD_GAP_PX })
  }
  const close = () => setPosition(null)
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape') close()
  }

  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={label}
        aria-describedby={position ? cardId : undefined}
        onMouseEnter={(event) => open(event.currentTarget)}
        onMouseLeave={close}
        onFocus={(event) => open(event.currentTarget)}
        onBlur={close}
        onKeyDown={handleKeyDown}
      >
        {trigger}
      </button>
      {position &&
        createPortal(
          <div ref={exitRef} id={cardId} role="tooltip" className="rw-network-card" style={position}>
            {children}
          </div>,
          document.body,
        )}
    </>
  )
}
