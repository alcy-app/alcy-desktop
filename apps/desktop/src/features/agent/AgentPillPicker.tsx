import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Button } from '../../shared/ui/Button'
import { MenuItem, MenuSeparator } from '../../shared/ui/Menu'
import { useTooltip } from '../../shared/ui/use-tooltip'
import { useExitMotionRef } from '../../shared/ui/motion/exit-motion'
import './agent.css'

interface PillOption {
  id: string
  label: string
  icon: ReactNode
  /** Shown on hover (e.g. what an approval mode does). */
  detail?: string
}

interface AgentPillPickerProps {
  options: PillOption[]
  selectedId: string | null
  /** Text of the trigger. */
  triggerLabel: string
  /** Accessible name of the trigger and title of the menu. */
  ariaLabel: string
  tooltip: string
  disabled: boolean
  /** Marks the trigger, e.g. `warning` while auto-approval is on. */
  tone?: 'warning'
  /** Item after a separator at the end of the menu. */
  action?: { label: string; onSelect: () => void }
  onSelect: (id: string) => void
}

/** Compact pill trigger in the composer toolbar with a menu of options. */
export function AgentPillPicker({ options, selectedId, triggerLabel, ariaLabel, tooltip: tooltipText, disabled, tone, action, onSelect }: AgentPillPickerProps) {
  const [open, setOpen] = useState(false)
  // WebKitGTK applies :focus-visible to pointer-driven focus, so the picker
  // tracks the last interaction and draws the ring only for the keyboard.
  const [pointerInteraction, setPointerInteraction] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const { triggerProps, tooltip } = useTooltip(tooltipText, { side: 'top', enabled: !open })

  if (disabled && open) setOpen(false)

  useEffect(() => {
    if (!open) return
    const selected = menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')
    const first = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')
    const target = selected ?? first
    target?.focus()
  }, [open])

  // Clicking elsewhere closes the menu and drops the focus restored to the trigger,
  // so the focus ring and its tooltip do not linger after the pointer leaves.
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return
      setOpen(false)
      setPointerInteraction(false)
      const active = document.activeElement
      if (active instanceof HTMLElement && rootRef.current?.contains(active)) active.blur()
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [])

  const exitRef = useExitMotionRef(menuRef)

  // Focus returns to the trigger only after a keyboard choice; moved by script
  // after a mouse click, it would leave the focus ring behind.
  const close = (restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) buttonRef.current?.focus()
  }

  return (
    <div
      ref={rootRef}
      className="agent-provider-picker"
      data-pointer-interaction={pointerInteraction || undefined}
      onPointerDown={() => setPointerInteraction(true)}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setOpen(false)
        setPointerInteraction(false)
      }}
      onKeyDown={(event) => {
        setPointerInteraction(false)
        if (event.key === 'Escape' && open) {
          event.preventDefault()
          event.stopPropagation()
          close(true)
          return
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || disabled) return
        event.preventDefault()
        if (!open) {
          setOpen(true)
          return
        }
        const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"], [role="menuitem"]') ?? [])
        if (items.length === 0) return
        const current = items.findIndex((item) => item === document.activeElement)
        const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        items[index]?.focus()
        items[index]?.scrollIntoView?.({ block: 'nearest' })
      }}
    >
      <Button
        ref={buttonRef}
        variant="ghost"
        className="agent-provider-trigger"
        data-tone={tone}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        {...triggerProps}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="agent-provider-trigger-icon" aria-hidden="true">{options.find((option) => option.id === selectedId)?.icon}</span>
        <span className="agent-provider-label">{triggerLabel}</span>
      </Button>
      {tooltip}
      {open && (
        <div ref={exitRef} id={menuId} className="ui-menu agent-provider-menu" role="menu" aria-label={ariaLabel}>
          {options.map((option) => (
            <div key={option.id} className="agent-provider-option" title={option.detail}>
              <MenuItem
                label={option.label}
                icon={option.icon}
                selected={option.id === selectedId}
                onSelect={() => {
                  onSelect(option.id)
                  close(!pointerInteraction)
                }}
              />
            </div>
          ))}
          {action && (
            <>
              <MenuSeparator />
              <div className="agent-provider-option">
                <MenuItem
                  label={action.label}
                  onSelect={() => {
                    setOpen(false)
                    action.onSelect()
                  }}
                />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
