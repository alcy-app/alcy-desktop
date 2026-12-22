import type { HTMLAttributes } from 'react'
import './badge.css'

type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'error' | 'info'

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone
  /** HTTP method or protocol. Its color comes from the shared `--method-*`/`--protocol-*` tokens and wins over `tone`. */
  method?: string
}

export function Badge({ tone = 'neutral', method, className, ...rest }: BadgeProps) {
  const classes = ['ui-badge', method ? 'ui-badge--method' : `ui-badge--${tone}`, className].filter(Boolean).join(' ')
  return <span className={classes} data-method={method?.toLowerCase()} {...rest} />
}
