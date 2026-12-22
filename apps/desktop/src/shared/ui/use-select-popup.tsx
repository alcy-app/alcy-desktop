import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { normalizeSearch } from '../search-text'
import { CheckIcon, SearchIcon } from './icons'
import { useExitMotionRef } from './motion/exit-motion'
import { OverlayMotionContext } from './overlay-motion-context'
import { placePopup } from './popup-position'
import { SelectPopupEmpty } from './SelectPopupEmpty'
import './select-popup.css'

export interface PopupOption {
  value: string
  label: string
  /** Heading of the group the option belongs to. */
  group?: string
  disabled?: boolean
  /** HTTP method, to paint the option like its badge. */
  method?: string
}

interface UseSelectPopupOptions {
  triggerRef: RefObject<HTMLElement | null>
  value: string
  options: PopupOption[]
  onChoose: (value: string) => void
}

const MAX_HEIGHT_PX = 320
const MIN_WIDTH_PX = 120
const PAGE_STEP = 8

/**
 * Themed option list for a select-like trigger. Focus stays on the trigger,
 * which routes its keys here: arrows, Home/End, Enter, Escape, and typing to
 * filter. The list lives in a portal so scrolling containers do not clip it.
 */
export function useSelectPopup({ triggerRef, value, options, onChoose }: UseSelectPopupOptions) {
  const listId = useId()
  const popupRef = useRef<HTMLDivElement>(null)
  const animateOverlay = useContext(OverlayMotionContext)
  const exitRef = useExitMotionRef(popupRef, animateOverlay)
  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeValue, setActiveValue] = useState<string | null>(null)

  const visible = useMemo(() => {
    const needle = normalizeSearch(query)
    return needle === '' ? options : options.filter((option) => normalizeSearch(option.label).includes(needle))
  }, [options, query])
  const enabled = visible.filter((option) => !option.disabled)
  // Filtering can drop the highlighted option; the first match takes over.
  const active = enabled.find((option) => option.value === activeValue) ?? enabled[0]
  const activeIndex = active ? visible.indexOf(active) : -1

  const open = (currentValue = value) => {
    setQuery('')
    setActiveValue(currentValue)
    setIsOpen(true)
  }
  const close = () => setIsOpen(false)
  const choose = (option: PopupOption | undefined) => {
    if (!option || option.disabled) return
    close()
    triggerRef.current?.focus()
    if (option.value !== value) onChoose(option.value)
  }
  const step = (delta: number) => {
    if (enabled.length === 0) return
    const index = active ? enabled.indexOf(active) : 0
    setActiveValue(enabled[Math.max(0, Math.min(index + delta, enabled.length - 1))].value)
  }

  // Measure the rendered list, then place it: it may need to open upwards.
  useLayoutEffect(() => {
    const popup = popupRef.current
    const trigger = triggerRef.current
    if (!isOpen || !popup || !trigger) return
    const anchor = trigger.getBoundingClientRect()
    popup.style.minWidth = `${Math.max(MIN_WIDTH_PX, anchor.width)}px`
    popup.style.maxHeight = `${MAX_HEIGHT_PX}px`
    const place = placePopup(
      anchor,
      { width: popup.offsetWidth, height: popup.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    )
    popup.style.top = `${place.top}px`
    popup.style.left = `${place.left}px`
    popup.style.maxHeight = `${Math.min(MAX_HEIGHT_PX, place.maxHeight)}px`
    popup.dataset.side = place.above ? 'top' : 'bottom'
  }, [isOpen, visible.length, triggerRef])

  useEffect(() => {
    if (!isOpen) return
    const closePopup = () => setIsOpen(false)
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!triggerRef.current?.contains(target) && !popupRef.current?.contains(target)) closePopup()
    }
    // Scrolling the page or zooming the canvas would detach the list from its trigger; scrolling the list itself is fine.
    const onScroll = (event: Event) => {
      if (!popupRef.current?.contains(event.target as Node)) closePopup()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', closePopup)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('wheel', onScroll, { capture: true, passive: true })
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', closePopup)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('wheel', onScroll, true)
    }
  }, [isOpen, triggerRef])

  useEffect(() => {
    if (!isOpen || activeIndex < 0) return
    document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [isOpen, activeIndex, listId])

  /** Keys while the list is open. Returns whether the key was used. */
  const handleOpenKey = (event: KeyboardEvent<HTMLElement>): boolean => {
    switch (event.key) {
      case 'ArrowDown':
        step(1)
        return true
      case 'ArrowUp':
        step(-1)
        return true
      case 'PageDown':
        step(PAGE_STEP)
        return true
      case 'PageUp':
        step(-PAGE_STEP)
        return true
      case 'Home':
        step(-enabled.length)
        return true
      case 'End':
        step(enabled.length)
        return true
      case 'Enter':
        choose(active)
        return true
      case 'Escape':
        close()
        return true
      case 'Tab':
        close()
        return false
      case 'Backspace':
        setQuery((current) => current.slice(0, -1))
        return true
      default:
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return false
        // Space chooses, unless it is part of what is being typed.
        if (event.key === ' ' && query === '') choose(active)
        else setQuery((current) => current + event.key)
        return true
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    let used: boolean
    if (isOpen) {
      used = handleOpenKey(event)
    } else {
      used = ['ArrowDown', 'ArrowUp', ' ', 'Enter'].includes(event.key) && !event.ctrlKey && !event.metaKey
      if (used) open()
    }
    if (!used) return
    event.preventDefault()
    // A modal behind the list must not react to the same key.
    event.stopPropagation()
  }

  const popup = isOpen
    ? createPortal(
        <div ref={exitRef} className={animateOverlay ? 'ui-select-popup' : 'ui-select-popup ui-select-popup--static'} onMouseDown={(event) => event.preventDefault()}>
          {query !== '' && (
            <div className="ui-select-popup-query" role="status">
              <SearchIcon size={12} />
              <span>{query}</span>
            </div>
          )}
          <ul id={listId} className="ui-select-popup-list" role="listbox">
            {visible.map((option, index) => (
              <li
                key={option.value}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={option.value === value}
                aria-disabled={option.disabled || undefined}
                data-active={option === active || undefined}
                data-group={option.group !== undefined && option.group !== visible[index - 1]?.group ? option.group : undefined}
                data-method={option.method}
                className="ui-select-popup-option"
                onMouseMove={() => {
                  if (!option.disabled) setActiveValue(option.value)
                }}
                onClick={() => choose(option)}
              >
                <span className="ui-select-popup-label">{option.label}</span>
                {option.value === value && <CheckIcon size={12} />}
              </li>
            ))}
          </ul>
          {visible.length === 0 && <SelectPopupEmpty />}
        </div>,
        document.body,
      )
    : null

  return {
    isOpen,
    open,
    close,
    onKeyDown,
    popup,
    ariaProps: {
      'aria-expanded': isOpen,
      'aria-controls': isOpen ? listId : undefined,
      'aria-activedescendant': isOpen && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined,
    },
  }
}
