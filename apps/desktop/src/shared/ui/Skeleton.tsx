import type { CSSProperties } from 'react'
import './skeleton.css'

interface SkeletonProps {
  /** Announced to screen readers; the bars themselves are decorative. */
  label: string
  /** Width of each bar, in percent, shaped like the content on its way. */
  rows?: number[]
  className?: string
}

const DEFAULT_ROWS = [62, 84, 48, 71]

/** Placeholder for content that is loading. Only shows after a moment, so quick loads do not flash. */
export function Skeleton({ label, rows = DEFAULT_ROWS, className }: SkeletonProps) {
  return (
    <div className={['ui-skeleton', className].filter(Boolean).join(' ')} role="status" aria-label={label}>
      {rows.map((width, index) => (
        <span key={index} className="ui-skeleton-bar" style={{ '--skeleton-width': `${width}%` } as CSSProperties} />
      ))}
    </div>
  )
}
