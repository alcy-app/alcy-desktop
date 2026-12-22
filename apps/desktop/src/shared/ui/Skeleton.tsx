import type { CSSProperties } from 'react'
import './skeleton.css'

interface SkeletonProps {
  /** Announced to screen readers. Leave out when the text is already on screen: the bars are decorative. */
  label?: string
  /** Width of each bar, in percent, shaped like the content on its way. */
  rows?: number[]
  className?: string
}

const DEFAULT_ROWS = [62, 84, 48, 71]

/** Placeholder for content that is loading. Only shows after a moment, so quick loads do not flash. */
export function Skeleton({ label, rows = DEFAULT_ROWS, className }: SkeletonProps) {
  return (
    <div className={['ui-skeleton', className].filter(Boolean).join(' ')} role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {rows.map((width, index) => (
        <span key={index} className="ui-skeleton-bar" style={{ '--skeleton-width': `${width}%` } as CSSProperties} />
      ))}
    </div>
  )
}
