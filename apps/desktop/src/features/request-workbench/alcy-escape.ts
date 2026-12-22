import alcyIconSource from '../../assets/alcy-icon.svg?raw'
import { canAnimate } from '../../shared/ui/motion/motion'

/**
 * Easter egg: pulling Alcy off the rest screen picks it up, kicking, and letting
 * go drops it on the window floor, from where it gallops out through the nearest side of the window.
 *
 * It lives outside React on purpose: it moves every frame and keeps running
 * after the screen it came from is gone.
 */

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Pixels the pointer must travel before a press becomes a pull. */
const PULL_THRESHOLD = 6
/** Where the hooves end, as a fraction of the icon's height. */
const HOOF_LINE = 0.942

const GRAVITY = 2200
const MAX_THROW_SPEED = 1400
const RUN_SPEED = 460
/** Distance covered by a full cycle of the legs. */
const STRIDE = 110
/** Seconds spent getting its bearings after landing. */
const PAUSE = 0.3

interface Leg {
  /** Index of the icon path the leg is drawn from. */
  path: number
  /** Region of that path to show, for legs that are part of the body outline. */
  crop?: [x: number, y: number, width: number, height: number]
  hip: [x: number, y: number]
  /** Front and hind legs move against each other, each pair slightly apart, as in a gallop. */
  phase: number
}

const BODY_PATH = 1
const EYE_PATH = 2
const VIEW_BOX = '850 550 2400 2350'
const BODY_CROP: Leg['crop'] = [850, 550, 2400, 1496]
const FAR_LEGS: Leg[] = [
  { path: 0, hip: [1830, 2080], phase: Math.PI + 0.6 },
  { path: 3, hip: [1484, 2080], phase: 0.6 },
]
const NEAR_LEGS: Leg[] = [
  { path: BODY_PATH, crop: [950, 1900, 450, 900], hip: [1230, 2000], phase: 0 },
  { path: BODY_PATH, crop: [1885, 1900, 205, 900], hip: [1980, 2000], phase: Math.PI },
]

type LegSwing = (degrees: (phase: number) => number) => void

function createFigure(): { svg: SVGSVGElement; swingLegs: LegSwing } {
  const paths = [...new DOMParser().parseFromString(alcyIconSource, 'image/svg+xml').querySelectorAll('path')]
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', VIEW_BOX)

  /** A nested `svg` crops to its own box, which avoids document-wide clip path ids. */
  const draw = (path: number, crop?: Leg['crop']): SVGElement => {
    const shape = document.importNode(paths[path], true)
    if (!crop) return shape
    const [x, y, width, height] = crop
    const box = document.createElementNS(SVG_NS, 'svg')
    box.setAttribute('x', String(x))
    box.setAttribute('y', String(y))
    box.setAttribute('width', String(width))
    box.setAttribute('height', String(height))
    box.setAttribute('viewBox', crop.join(' '))
    box.append(shape)
    return box
  }

  const legs: Array<Leg & { group: SVGGElement }> = []
  const appendLeg = (leg: Leg) => {
    const group = document.createElementNS(SVG_NS, 'g')
    group.append(draw(leg.path, leg.crop))
    svg.append(group)
    legs.push({ ...leg, group })
  }

  FAR_LEGS.forEach(appendLeg)
  svg.append(draw(BODY_PATH, BODY_CROP), draw(EYE_PATH))
  NEAR_LEGS.forEach(appendLeg)

  return {
    svg,
    swingLegs: (degrees) => {
      for (const { group, hip, phase } of legs) {
        group.setAttribute('transform', `rotate(${degrees(phase).toFixed(2)} ${hip[0]} ${hip[1]})`)
      }
    },
  }
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)
/** Frame-rate independent smoothing: how much of the gap to close in `dt` seconds. */
const approach = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)

interface AlcyEscapeOptions {
  /** The pull started: Alcy left its place. */
  onLeave: () => void
  /** Alcy is out of the window. */
  onGone: () => void
}

/** Starts watching a press on the icon. Nothing happens unless it becomes a pull. */
export function watchAlcyPull(icon: Element, pointerId: number, start: { x: number; y: number }, options: AlcyEscapeOptions): void {
  if (!canAnimate(icon)) return
  let release: (() => void) | undefined
  const pointer = { ...start }

  const handleMove = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return
    pointer.x = event.clientX
    pointer.y = event.clientY
    if (release || Math.hypot(pointer.x - start.x, pointer.y - start.y) < PULL_THRESHOLD) return
    release = pickUp(icon.getBoundingClientRect(), start, pointer, options.onGone)
    options.onLeave()
  }
  const stop = () => {
    window.removeEventListener('pointermove', handleMove)
    window.removeEventListener('pointerup', handleEnd)
    window.removeEventListener('pointercancel', handleEnd)
    window.removeEventListener('blur', stop)
    release?.()
  }
  const handleEnd = (event: PointerEvent) => {
    if (event.pointerId === pointerId) stop()
  }

  window.addEventListener('pointermove', handleMove)
  window.addEventListener('pointerup', handleEnd)
  window.addEventListener('pointercancel', handleEnd)
  // Losing the window mid-pull swallows the release.
  window.addEventListener('blur', stop)
}

/** Puts Alcy in the pointer's hand and runs it until it leaves. Returns the release. */
function pickUp(
  box: { left: number; top: number; width: number; height: number },
  start: { x: number; y: number },
  pointer: Readonly<{ x: number; y: number }>,
  onGone: () => void,
): () => void {
  const { width, height } = box
  const grip = { x: start.x - box.left, y: start.y - box.top }
  const { svg, swingLegs } = createFigure()

  // The outer element hangs from the grip; the drawing inside turns and squashes on its own.
  const element = document.createElement('div')
  element.className = 'rw-alcy-escape'
  element.setAttribute('aria-hidden', 'true')
  element.style.width = `${width}px`
  element.style.height = `${height}px`
  element.style.transformOrigin = `${grip.x}px ${grip.y}px`
  element.append(svg)
  document.body.append(element)

  let phase: 'held' | 'falling' | 'pausing' | 'running' = 'held'
  let x = box.left
  let y = box.top
  let velocityX = 0
  let velocityY = 0
  let tilt = 0
  let tiltSpeed = 0
  let legCycle = 0
  let legReach = 0
  let direction = 1
  let facing = 1
  let squash = 0
  let pause = 0
  let runSpeed = 0
  let pitch = 0
  let lastTime: number | undefined

  const hold = (dt: number) => {
    const follow = approach(28, dt)
    const stepX = (pointer.x - grip.x - x) * follow
    const stepY = (pointer.y - grip.y - y) * follow
    x += stepX
    y += stepY
    const smoothing = approach(18, dt)
    velocityX += (stepX / dt - velocityX) * smoothing
    velocityY += (stepY / dt - velocityY) * smoothing
    // The faster it is shaken, the harder it kicks.
    const agitation = clamp(Math.hypot(velocityX, velocityY) / 900, 0, 1)
    legCycle += (8 + agitation * 10) * dt
    legReach += (14 + agitation * 16 - legReach) * approach(8, dt)
  }

  const fall = (dt: number) => {
    velocityY += GRAVITY * dt
    x = clamp(x + velocityX * dt, 0, Math.max(0, window.innerWidth - width))
    y += velocityY * dt
    legCycle += 14 * dt
    const floor = window.innerHeight - height * HOOF_LINE
    if (y < floor) return
    y = floor
    squash = clamp(velocityY / 5000, 0, 0.28)
    if (velocityY > 500) {
      velocityY *= -0.22
      velocityX *= 0.4
      return
    }
    phase = 'pausing'
    // Decided on landing, since a throw may have carried it to the other side.
    direction = x + width / 2 < window.innerWidth / 2 ? -1 : 1
  }

  const settle = (dt: number) => {
    y = window.innerHeight - height * HOOF_LINE
    legReach += (0 - legReach) * approach(12, dt)
    pause += dt
    if (pause < PAUSE) return
    phase = 'running'
    legCycle = 0
  }

  const run = (dt: number) => {
    runSpeed += (RUN_SPEED - runSpeed) * approach(5, dt)
    x += direction * runSpeed * dt
    legCycle += (runSpeed * dt * Math.PI * 2) / STRIDE
    legReach += (36 - legReach) * approach(8, dt)
    // Each bound lifts the front first and is in the air while the legs are stretched out.
    const effort = runSpeed / RUN_SPEED
    pitch = -Math.cos(legCycle) * 7 * effort
    y = window.innerHeight - height * HOOF_LINE - Math.max(0, Math.sin(legCycle)) * height * 0.14 * effort
  }

  const frame = (time: number) => {
    // A long gap (hidden window) must not become a jump.
    const dt = clamp((time - (lastTime ?? time - 16)) / 1000, 0.001, 0.032)
    lastTime = time

    if (phase === 'held') hold(dt)
    else if (phase === 'falling') fall(dt)
    else if (phase === 'pausing') settle(dt)
    else run(dt)

    if (phase === 'running' && (x > window.innerWidth || x < -width)) {
      element.remove()
      onGone()
      return
    }

    // Swings like a pendulum behind the hand, and straightens up once released.
    const tiltTarget = phase === 'held' ? clamp(velocityX * 0.05, -50, 50) : 0
    tiltSpeed += ((tiltTarget - tilt) * 160 - tiltSpeed * 11) * dt
    tilt += tiltSpeed * dt
    squash += (0 - squash) * approach(14, dt)
    if (phase === 'pausing' || phase === 'running') facing += (direction - facing) * approach(12, dt)

    element.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${tilt.toFixed(2)}deg)`
    svg.style.transform = `scale(${(facing * (1 + squash * 0.6)).toFixed(3)}, ${(1 - squash).toFixed(3)}) rotate(${pitch.toFixed(2)}deg)`
    swingLegs((offset) => Math.sin(legCycle + offset) * legReach)
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)

  return () => {
    if (phase !== 'held') return
    phase = 'falling'
    velocityX = clamp(velocityX, -MAX_THROW_SPEED, MAX_THROW_SPEED)
    velocityY = clamp(velocityY, -MAX_THROW_SPEED, MAX_THROW_SPEED)
  }
}
