import { forwardRef, useImperativeHandle, useRef, useState, type KeyboardEvent, type MouseEvent, type SelectHTMLAttributes } from 'react'
import { ChevronDownIcon } from './icons'
import { useSelectPopup, type PopupOption } from './use-select-popup'
import './forms.css'

type SelectProps = SelectHTMLAttributes<HTMLSelectElement>

function readOptions(select: HTMLSelectElement): PopupOption[] {
  return Array.from(select.options)
    .filter((option) => !option.hidden)
    .map((option) => {
      const group = option.parentElement instanceof HTMLOptGroupElement ? option.parentElement : null
      return {
        value: option.value,
        label: option.label || option.text,
        group: group?.label,
        disabled: option.disabled || group?.disabled,
        method: option.dataset.method,
      }
    })
}

/**
 * Native `<select>` with the app's own option list. The native element stays as
 * the focusable field and the source of the value: labels, `onChange`,
 * `<option>`/`<optgroup>` children and form semantics work as usual, only the
 * system popup is replaced. Give an `<option>` a `data-method` to color it.
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, onMouseDown, onKeyDown, onBlur, ...rest },
  ref,
) {
  const selectRef = useRef<HTMLSelectElement>(null)
  useImperativeHandle(ref, () => selectRef.current as HTMLSelectElement)
  // Read from the DOM on opening, so any children that render options work.
  const [snapshot, setSnapshot] = useState<{ options: PopupOption[]; value: string }>({ options: [], value: '' })

  const popup = useSelectPopup({
    triggerRef: selectRef,
    value: snapshot.value,
    options: snapshot.options,
    onChoose: (value) => {
      const select = selectRef.current
      if (!select) return
      select.value = value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    },
  })

  const openList = (select: HTMLSelectElement) => {
    setSnapshot({ options: readOptions(select), value: select.value })
    popup.open(select.value)
  }

  const handleMouseDown = (event: MouseEvent<HTMLSelectElement>) => {
    onMouseDown?.(event)
    if (event.button !== 0 || event.defaultPrevented) return
    // Keeps the system popup closed; focus has to be given by hand.
    event.preventDefault()
    if (rest.disabled) return
    event.currentTarget.focus()
    if (popup.isOpen) popup.close()
    else openList(event.currentTarget)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLSelectElement>) => {
    onKeyDown?.(event)
    if (event.defaultPrevented) return
    const wasOpen = popup.isOpen
    popup.onKeyDown(event)
    // The hook opens with its last snapshot; replace it with the current options.
    if (!wasOpen && event.defaultPrevented) openList(event.currentTarget)
  }

  return (
    <span className="ui-select-wrapper">
      <select
        {...rest}
        {...popup.ariaProps}
        ref={selectRef}
        className={className ? `ui-select ${className}` : 'ui-select'}
        onMouseDown={handleMouseDown}
        onKeyDown={handleKeyDown}
        onBlur={(event) => {
          onBlur?.(event)
          popup.close()
        }}
      />
      <ChevronDownIcon size={12} className="ui-select-chevron" />
      {popup.popup}
    </span>
  )
})
