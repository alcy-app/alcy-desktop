import { useRef, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '../../test-utils'
import { FloatingPanelHandles } from './FloatingPanelHandles'
import { PanelDockOverlay } from './PanelDockOverlay'
import { dockPreviewRect, type PanelPlace, type PanelRect, type PanelSide } from './panel-geometry'
import { useFloatingPanel } from './use-floating-panel'
import { usePanelDockDrag } from './use-panel-dock-drag'

const REGION = { left: 0, top: 50, width: 1000, height: 600 }
const FLOATING_RECT = { left: 300, top: 100, width: 300, height: 300 }
const STORAGE_KEY = 'test:floating-rect'
const SIDES: PanelSide[] = ['right', 'left', 'bottom']

interface PanelProps {
  initialPlace: PanelPlace
  onPlace: (place: PanelPlace) => void
  bounds?: PanelRect
}

function Panel({ initialPlace, onPlace, bounds = REGION }: PanelProps) {
  const [place, setPlace] = useState(initialPlace)
  const elementRef = useRef<HTMLDivElement>(null)
  const floating = useFloatingPanel({ elementRef, bounds, minSize: { width: 200, height: 150 }, initialRect: () => FLOATING_RECT, storageKey: STORAGE_KEY })
  const { moving, preview, startDrag } = usePanelDockDrag({
    place,
    sides: SIDES,
    measureRegion: () => REGION,
    measurePanel: () => (place === 'floating' ? floating.rect : dockPreviewRect(place, REGION, 300)),
    previewRect: (side) => dockPreviewRect(side, REGION, 300),
    floating,
    onPlace: (next) => {
      onPlace(next)
      setPlace(next)
    },
  })
  return (
    <>
      <div ref={elementRef} data-testid="panel" style={place === 'floating' ? floating.rect : { width: 300 }}>
        <header onPointerDown={startDrag}>
          <span>Chat</span>
          <button type="button">New chat</button>
        </header>
        {place === 'floating' && <FloatingPanelHandles onResizeStart={floating.startResizing} />}
      </div>
      <PanelDockOverlay moving={moving} preview={preview} label={preview && preview.place} />
    </>
  )
}

function setup(initialPlace: PanelPlace, bounds?: PanelRect) {
  const onPlace = vi.fn()
  const view = render(<Panel initialPlace={initialPlace} onPlace={onPlace} bounds={bounds} />)
  return {
    onPlace,
    ...view,
    setBounds: (next: PanelRect) => view.rerender(<Panel initialPlace={initialPlace} onPlace={onPlace} bounds={next} />),
  }
}

const panel = () => screen.getByTestId('panel')
const preview = () => document.querySelector<HTMLElement>('.panel-dock-preview')
const press = (x: number, y: number) => fireEvent.pointerDown(screen.getByText('Chat'), { button: 0, clientX: x, clientY: y })
const move = (x: number, y: number) => fireEvent.pointerMove(window, { clientX: x, clientY: y })
const release = () => fireEvent.pointerUp(window)

describe('usePanelDockDrag, docked', () => {
  it('previews the side reached and docks there on release', () => {
    const { onPlace } = setup('right')
    press(750, 60)
    move(100, 300)
    expect(preview()).toHaveAttribute('data-place', 'left')
    move(500, 640)
    expect(preview()).toHaveAttribute('data-place', 'bottom')

    release()
    expect(onPlace).toHaveBeenCalledExactlyOnceWith('bottom')
    expect(preview()).not.toBeInTheDocument()
  })

  it('detaches in the middle, with the header still under the pointer', () => {
    const { onPlace } = setup('right')
    press(850, 60)
    move(500, 200)
    expect(preview()).toHaveAttribute('data-place', 'floating')
    move(520, 210)

    release()
    expect(onPlace).toHaveBeenCalledExactlyOnceWith('floating')
    // Grabbed at the middle of the docked header, 10px below its top.
    expect(panel()).toHaveStyle({ left: '370px', top: '200px', width: '300px', height: '300px' })
  })

  it('treats a press without movement as a click and stays put while over its own place', () => {
    const { onPlace } = setup('right')
    press(850, 60)
    move(852, 61)
    expect(preview()).not.toBeInTheDocument()
    release()

    press(850, 60)
    move(720, 90)
    expect(preview()).toHaveAttribute('data-place', 'right')
    release()
    expect(onPlace).not.toHaveBeenCalled()
  })

  it('cancels with Escape and leaves the header buttons alone', () => {
    const { onPlace } = setup('right')
    press(850, 60)
    move(100, 300)
    fireEvent.keyDown(window, { key: 'Escape' })
    release()

    fireEvent.pointerDown(screen.getByRole('button', { name: 'New chat' }), { button: 0, clientX: 850, clientY: 60 })
    move(100, 300)
    release()

    expect(onPlace).not.toHaveBeenCalled()
    expect(preview()).not.toBeInTheDocument()
  })
})

describe('usePanelDockDrag, floating', () => {
  it('follows the pointer inside the window and remembers where it was left', () => {
    const { onPlace } = setup('floating')
    press(400, 110)
    move(450, 160)
    expect(panel()).toHaveStyle({ left: '350px', top: '150px' })
    expect(preview()).not.toBeInTheDocument()
    move(450, -500)
    expect(panel()).toHaveStyle({ left: '350px', top: '50px' })

    release()
    expect(onPlace).not.toHaveBeenCalled()
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toEqual({ left: 350, top: 50, width: 300, height: 300 })
  })

  it('docks only with the pointer at a side, keeping the place to float back to', () => {
    const { onPlace } = setup('floating')
    press(400, 110)
    move(900, 300)
    expect(preview()).not.toBeInTheDocument()
    move(990, 300)
    expect(preview()).toHaveAttribute('data-place', 'right')

    release()
    expect(onPlace).toHaveBeenCalledExactlyOnceWith('right')
    // None of the floating position is left on the docked element.
    expect(panel().style.left).toBe('')
    expect(panel().style.width).toBe('300px')
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('goes back where it was with Escape', () => {
    setup('floating')
    press(400, 110)
    move(500, 210)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(panel()).toHaveStyle({ left: '300px', top: '100px' })
  })
})

describe('useFloatingPanel', () => {
  it('resizes from an edge or corner down to the minimum size', () => {
    setup('floating')
    const handle = (edge: string) => document.querySelector(`.floating-panel-handle--${edge}`)!
    fireEvent.pointerDown(handle('se'), { button: 0, clientX: 600, clientY: 400 })
    move(650, 420)
    release()
    expect(panel()).toHaveStyle({ left: '300px', top: '100px', width: '350px', height: '320px' })

    fireEvent.pointerDown(handle('w'), { button: 0, clientX: 300, clientY: 200 })
    move(900, 200)
    release()
    expect(panel()).toHaveStyle({ left: '450px', width: '200px' })
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!)).toEqual({ left: 450, top: 100, width: 200, height: 320 })
  })

  it('stays inside a smaller window and returns to its place when it grows back', () => {
    const { setBounds } = setup('floating')
    setBounds({ left: 0, top: 50, width: 400, height: 250 })
    expect(panel()).toHaveStyle({ left: '100px', top: '50px', width: '300px', height: '250px' })
    setBounds(REGION)
    expect(panel()).toHaveStyle({ left: '300px', top: '100px', height: '300px' })
  })

  it('ignores a stored rect it cannot read', () => {
    window.localStorage.setItem(STORAGE_KEY, '{"left":"a"}')
    setup('floating')
    expect(panel()).toHaveStyle({ left: '300px', top: '100px' })
  })
})
