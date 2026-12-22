import { useCallback, useState } from 'react'
import type { CSSProperties } from 'react'

/** Which floating panel is over which: the one opened or used last is in front. */
export function useFloatingStack<Id extends string>(ids: readonly Id[]) {
  const [order, setOrder] = useState(ids)

  const raise = useCallback((id: Id) => {
    setOrder((current) => (current.at(-1) === id ? current : [...current.filter((other) => other !== id), id]))
  }, [])
  const styleOf = (id: Id) => ({ '--floating-order': order.indexOf(id) }) as CSSProperties

  return { raise, styleOf }
}

export type FloatingStack<Id extends string> = ReturnType<typeof useFloatingStack<Id>>
