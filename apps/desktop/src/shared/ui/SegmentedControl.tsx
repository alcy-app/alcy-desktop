import { useRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useSlidingIndicator } from './motion/use-sliding-indicator'
import './segmented-control.css'

interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
  trailing?: ReactNode
  disabled?: boolean
  /** Extra class for the option, such as the color of a count in `trailing`. */
  className?: string
}

interface SegmentedControlProps<T extends string> {
  options: Array<SegmentedOption<T>>
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  /** `stacked`: vertical list of options (forms); `inline`: compact horizontal track (toolbars). */
  layout?: 'stacked' | 'inline'
  /** Option height in the `inline` layout. */
  size?: 'sm' | 'md'
  className?: string
}

/**
 * Group of mutually exclusive options (`role="radiogroup"`). Follows the WAI-ARIA
 * radiogroup pattern: only the checked option is in the Tab order, and arrows
 * (plus Home/End) move focus and selection together, skipping disabled options.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  layout = 'stacked',
  size = 'md',
  className,
}: SegmentedControlProps<T>) {
  const groupRef = useRef<HTMLDivElement>(null)
  // Only the inline track has a thumb to move.
  useSlidingIndicator(groupRef, layout === 'inline' ? value : null, { activeSelector: '.ui-segmented-option--active', pseudoElement: '::before' })
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const enabledIndexes = options.flatMap((option, index) => (option.disabled ? [] : [index]))
  const checkedIndex = options.findIndex((option) => option.value === value)
  // With no checked option (or a disabled one), the first enabled option takes the Tab stop.
  const tabStop = checkedIndex >= 0 && !options[checkedIndex].disabled ? checkedIndex : enabledIndexes[0]

  const select = (index: number) => {
    optionRefs.current[index]?.focus()
    if (options[index].value !== value) onChange(options[index].value)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (enabledIndexes.length === 0) return
    const position = enabledIndexes.indexOf(index)
    const step = (delta: number) =>
      enabledIndexes[(position + delta + enabledIndexes.length) % enabledIndexes.length]
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault()
        select(step(1))
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault()
        select(step(-1))
        break
      case 'Home':
        event.preventDefault()
        select(enabledIndexes[0])
        break
      case 'End':
        event.preventDefault()
        select(enabledIndexes[enabledIndexes.length - 1])
        break
      default:
        break
    }
  }

  const groupClass = [
    'ui-segmented',
    `ui-segmented--${layout}`,
    layout === 'inline' && size === 'sm' ? 'ui-segmented--sm' : null,
    className,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div ref={groupRef} className={groupClass} role="radiogroup" aria-label={ariaLabel}>
      {options.map((option, index) => {
        const isActive = option.value === value
        const optionClass = ['ui-segmented-option', isActive ? 'ui-segmented-option--active' : null, option.className]
          .filter(Boolean)
          .join(' ')
        return (
          <button
            key={option.value}
            ref={(element) => {
              optionRefs.current[index] = element
            }}
            type="button"
            role="radio"
            aria-checked={isActive}
            disabled={option.disabled}
            tabIndex={index === tabStop ? 0 : -1}
            className={optionClass}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            <span className="ui-segmented-label">{option.label}</span>
            {/* Space for the accessible name ("Failures 2") only; it takes no width in the flex row. */}
            {option.trailing != null && ' '}
            {option.trailing}
          </button>
        )
      })}
    </div>
  )
}
