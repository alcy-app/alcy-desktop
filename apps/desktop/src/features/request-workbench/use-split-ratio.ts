import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react'

const STORAGE_KEY = 'alcy:panel:tool-split'
const EVEN = 0.5
const MIN = 0.2
const MAX = 0.8
const KEYBOARD_STEP = 0.02

const clamp = (ratio: number) => Math.max(MIN, Math.min(MAX, ratio))

function load(): number {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    const parsed = stored === null ? NaN : Number(stored)
    return Number.isFinite(parsed) ? clamp(parsed) : EVEN
  } catch {
    return EVEN
  }
}

function save(ratio: number) {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(ratio))
  } catch {
    // Storage failure affects persistence only; the divider stays where it was put this session.
  }
}

/**
 * Share of the panel its left side takes. A share, not a width, because the same
 * panel goes from the width of the window to that of a small floating one.
 */
export function useSplitRatio(containerRef: RefObject<HTMLElement | null>) {
  const [ratio, setRatio] = useState(load)
  const [isResizing, setIsResizing] = useState(false)

  const change = (next: number) => {
    setRatio(clamp(next))
    save(clamp(next))
  }

  // Saved on release, read by a listener that lives for the whole gesture.
  const latestRef = useRef(ratio)
  useEffect(() => {
    latestRef.current = ratio
  }, [ratio])

  useEffect(() => {
    if (!isResizing) return
    const handlePointerMove = (event: PointerEvent) => {
      const container = containerRef.current?.getBoundingClientRect()
      if (container && container.width > 0) setRatio(clamp((event.clientX - container.left) / container.width))
    }
    const finish = () => {
      setIsResizing(false)
      save(latestRef.current)
    }
    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
  }, [isResizing, containerRef])

  const handleProps = {
    onPointerDown: (event: ReactPointerEvent) => {
      if (event.button !== 0) return
      // No text selection while dragging the divider.
      event.preventDefault()
      setIsResizing(true)
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      change(ratio + (event.key === 'ArrowLeft' ? -KEYBOARD_STEP : KEYBOARD_STEP))
    },
    onDoubleClick: () => change(EVEN),
    'aria-valuenow': Math.round(ratio * 100),
    'aria-valuemin': MIN * 100,
    'aria-valuemax': MAX * 100,
  }

  return { ratio, isResizing, handleProps }
}
