import { useRef } from 'react'
import { ChevronDownIcon } from '../../../shared/ui/icons'
import { useSelectPopup } from '../../../shared/ui/use-select-popup'
import './option-select.css'

export interface SelectOption<T extends string> {
  value: T
  label: string
}

interface OptionSelectProps<T extends string> {
  id: string
  value: T
  options: SelectOption<T>[]
  onChange: (value: T) => void
}

/** Single choice drawn as a button, for places where the field has its own look. Same list as `Select`. */
export function OptionSelect<T extends string>({ id, value, options, onChange }: OptionSelectProps<T>) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const selected = options.find((option) => option.value === value)
  const { isOpen, open, close, onKeyDown, popup, ariaProps } = useSelectPopup({
    triggerRef,
    value,
    options,
    onChoose: (next) => onChange(next as T),
  })

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="ui-option-select"
        role="combobox"
        aria-haspopup="listbox"
        {...ariaProps}
        onClick={() => (isOpen ? close() : open())}
        onKeyDown={onKeyDown}
      >
        <span className="ui-option-select-value">{selected?.label}</span>
        <ChevronDownIcon
          size={12}
          className={isOpen ? 'ui-option-select-chevron ui-option-select-chevron--open' : 'ui-option-select-chevron'}
        />
      </button>
      {popup}
    </>
  )
}
