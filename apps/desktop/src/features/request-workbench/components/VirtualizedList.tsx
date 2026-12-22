import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type UIEvent,
} from 'react'

export interface VirtualizedListHandle {
  scrollToTop: () => void
  scrollToEnd: () => void
  /** `nearest` scrolls just enough to show the item; the default brings it to the top. */
  scrollToKey: (key: string, align?: 'start' | 'nearest') => void
  isAtEnd: () => boolean
}

interface VirtualizedListProps<T> {
  items: T[]
  getKey: (item: T) => string
  estimatedRowHeight: number
  renderItem: (item: T) => ReactNode
  className?: string
  ariaLabel: string
  id?: string
  /** Row groups let data tables reuse measured virtualization and table semantics. In a `listbox`, `renderItem` provides the options. */
  role?: 'list' | 'rowgroup' | 'listbox'
  onScrollStateChange?: (atEnd: boolean) => void
}

const OVERSCAN_PX = 240
const END_THRESHOLD_PX = 20

const ROW_ROLES = { list: 'listitem', rowgroup: 'row', listbox: 'presentation' } as const

function atEnd(element: HTMLDivElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= END_THRESHOLD_PX
}

interface MeasuredRowProps {
  itemKey: string
  top: number
  onMeasure: (key: string, height: number) => void
  children: ReactNode
  role: 'listitem' | 'row' | 'presentation'
  index: number
  total: number
}

function MeasuredRow({ itemKey, top, onMeasure, children, role, index, total }: MeasuredRowProps) {
  const rowRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = rowRef.current
    if (!element) return
    const measure = () => onMeasure(itemKey, Math.ceil(element.getBoundingClientRect().height))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [children, itemKey, onMeasure])

  return (
    <div ref={rowRef} role={role} aria-rowindex={role === 'row' ? index + 2 : undefined} aria-posinset={role === 'listitem' ? index + 1 : undefined} aria-setsize={role === 'listitem' ? total : undefined} className="virtual-list-row" style={{ transform: `translateY(${top}px)` }}>
      {children}
    </div>
  )
}

/** Virtualized rows use measured heights, including expanded console entries. */
function VirtualizedListInner<T>(
  {
    items,
    getKey,
    estimatedRowHeight,
    renderItem,
    className,
    ariaLabel,
    id,
    role = 'list',
    onScrollStateChange,
  }: VirtualizedListProps<T>,
  ref: React.ForwardedRef<VirtualizedListHandle>,
) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [heights, setHeights] = useState(() => new Map<string, number>())
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(320)

  const measureRow = useCallback((key: string, height: number) => {
    if (height <= 0) return
    setHeights((current) => {
      if (current.get(key) === height) return current
      const next = new Map(current)
      next.set(key, height)
      return next
    })
  }, [])

  useLayoutEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const measure = () => setViewportHeight(element.clientHeight || 320)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const layout = useMemo(() => {
    const offsets: number[] = []
    let totalHeight = 0
    for (const item of items) {
      offsets.push(totalHeight)
      totalHeight += heights.get(getKey(item)) ?? estimatedRowHeight
    }
    return { offsets, totalHeight }
  }, [estimatedRowHeight, getKey, heights, items])

  const startBoundary = Math.max(0, scrollTop - OVERSCAN_PX)
  const endBoundary = scrollTop + viewportHeight + OVERSCAN_PX
  let startIndex = 0
  while (
    startIndex < items.length &&
    layout.offsets[startIndex] + (heights.get(getKey(items[startIndex])) ?? estimatedRowHeight) < startBoundary
  ) {
    startIndex += 1
  }
  let endIndex = startIndex
  while (endIndex < items.length && layout.offsets[endIndex] < endBoundary) endIndex += 1

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget
    setScrollTop(element.scrollTop)
    onScrollStateChange?.(atEnd(element))
  }

  useImperativeHandle(
    ref,
    () => ({
      scrollToTop() {
        if (viewportRef.current) viewportRef.current.scrollTop = 0
        setScrollTop(0)
      },
      scrollToKey(key: string, align = 'start') {
        const element = viewportRef.current
        const index = items.findIndex((item) => getKey(item) === key)
        if (!element || index < 0) return
        const top = layout.offsets[index]
        const height = heights.get(key) ?? estimatedRowHeight
        const below = top + height > element.scrollTop + element.clientHeight
        if (top < element.scrollTop || below) {
          const next = below && align === 'nearest' ? top + height - element.clientHeight : top
          element.scrollTop = next
          setScrollTop(next)
        }
      },
      scrollToEnd() {
        const element = viewportRef.current
        if (!element) return
        element.scrollTop = element.scrollHeight
        setScrollTop(element.scrollTop)
        onScrollStateChange?.(true)
      },
      isAtEnd() {
        return viewportRef.current ? atEnd(viewportRef.current) : true
      },
    }),
    [onScrollStateChange, items, getKey, layout, heights, estimatedRowHeight],
  )

  return (
    <div
      ref={viewportRef}
      id={id}
      role={role}
      aria-label={ariaLabel}
      className={['virtual-list', className].filter(Boolean).join(' ')}
      onScroll={handleScroll}
    >
      <div className="virtual-list-spacer" role={role === 'list' ? undefined : 'presentation'} style={{ height: layout.totalHeight }}>
        {items.slice(startIndex, endIndex).map((item, visibleIndex) => {
          const index = startIndex + visibleIndex
          const key = getKey(item)
          return (
            <MeasuredRow key={key} itemKey={key} top={layout.offsets[index]} onMeasure={measureRow} role={ROW_ROLES[role]} index={index} total={items.length}>
              {renderItem(item)}
            </MeasuredRow>
          )
        })}
      </div>
    </div>
  )
}

export const VirtualizedList = forwardRef(VirtualizedListInner) as <T>(
  props: VirtualizedListProps<T> & { ref?: React.ForwardedRef<VirtualizedListHandle> },
) => ReactNode
