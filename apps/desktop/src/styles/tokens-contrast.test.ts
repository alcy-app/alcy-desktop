import { describe, expect, it } from 'vitest'
import { SCREENSHOT_PALETTES } from '../features/request-workbench/screenshot/screenshot-palette'
import { THEME_PREVIEW } from '../shared/appearance/theme'
import tokensCss from './tokens.css?raw'

type Rgb = [number, number, number]

const css = tokensCss.replace(/\/\*[\s\S]*?\*\//g, '')

function declarations(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('\n}', start))
  return Object.fromEntries([...body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]))
}

const light = declarations(':root')
const THEMES = { light, dark: { ...light, ...declarations("[data-theme='dark']") } }

function parseHex(value: string): Rgb {
  const hex = value.slice(1)
  const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex
  return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as Rgb
}

/** Resolves a token to an opaque color; a mix with `transparent` is painted over `under`. */
function resolve(tokens: Record<string, string>, value: string, under: Rgb): Rgb {
  const reference = /^var\((--[a-z0-9-]+)\)$/.exec(value)
  if (reference) return resolve(tokens, tokens[reference[1]], under)
  if (value.startsWith('#')) return parseHex(value)
  const mix = /^color-mix\(in srgb, (.+?) (\d+)%, (.+)\)$/.exec(value)
  if (!mix) throw new Error(`unsupported color: ${value}`)
  const share = Number(mix[2]) / 100
  const first = resolve(tokens, mix[1], under)
  const second = mix[3] === 'transparent' ? under : resolve(tokens, mix[3], under)
  return first.map((channel, index) => channel * share + second[index] * (1 - share)) as Rgb
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((channel) => {
    const ratio = channel / 255
    return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: Rgb, b: Rgb): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

const SURFACES = ['--bg', '--surface', '--surface-raised', '--surface-overlay']
const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].map((name) => `--method-${name}`)
const PROTOCOLS = ['graphql', 'websocket', 'grpc'].map((name) => `--protocol-${name}`)
const TEXT = [
  '--text', '--text-muted', '--text-heading', '--accent-strong', '--link', '--variable',
  '--success', '--warning', '--error', '--info',
  '--syntax-key', '--syntax-string', '--syntax-number', '--syntax-keyword',
  ...METHODS, ...PROTOCOLS,
]

describe.each(Object.entries(THEMES))('%s theme contrast', (_, tokens) => {
  const color = (name: string, under: Rgb = [0, 0, 0]) => resolve(tokens, `var(${name})`, under)

  it.each(TEXT)('%s reads as text on every surface', (name) => {
    for (const surface of SURFACES) expect(contrast(color(name), color(surface)), surface).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['--accent', '--accent-hover', '--accent-pressed'])('text on %s is legible', (name) => {
    expect(contrast(color('--on-accent'), color(name))).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['--success-solid', '--success-solid-hover', '--warning-solid', '--error-solid', '--error-solid-hover'])('text on %s is legible', (name) => {
    expect(contrast(color('--on-status'), color(name))).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['success', 'warning', 'error', 'info'])('%s text reads on its own tint', (tone) => {
    for (const surface of SURFACES) {
      const tint = color(`--${tone}-soft`, color(surface))
      expect(contrast(color(`--${tone}-on-soft`), tint), surface).toBeGreaterThanOrEqual(4.5)
    }
  })

  it.each([...METHODS, ...PROTOCOLS])('%s badge text reads on its own tint', (name) => {
    for (const surface of SURFACES) {
      const tint = resolve(tokens, `color-mix(in srgb, var(${name}) 11%, transparent)`, color(surface))
      const text = resolve(tokens, `color-mix(in srgb, var(${name}) 84%, var(--text-heading))`, [0, 0, 0])
      expect(contrast(text, tint), surface).toBeGreaterThanOrEqual(4.5)
    }
  })

  it.each(['--accent-soft', '--accent-softer'])('selected text reads on %s', (tint) => {
    for (const surface of SURFACES) {
      expect(contrast(color('--accent-strong'), color(tint, color(surface))), surface).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('text reads on the selection background', () => {
    for (const name of ['--text', '--text-heading']) expect(contrast(color(name), color('--selection-bg')), name).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['--control-border', '--focus'])('%s stands out from every surface', (name) => {
    for (const surface of SURFACES) expect(contrast(color(name), color(surface)), surface).toBeGreaterThanOrEqual(3)
  })
})

describe('palette copies', () => {
  const COPIED = {
    bg: '--bg', surface: '--surface', surfaceRaised: '--surface-raised', border: '--border', borderSubtle: '--border-subtle',
    text: '--text', textMuted: '--text-muted', textHeading: '--text-heading', accent: '--accent', accentStrong: '--accent-strong',
    onAccent: '--on-accent', success: '--success', warning: '--warning', error: '--error', info: '--info',
  } as const

  it.each(['light', 'dark'] as const)('the %s share image and theme preview match the tokens', (theme) => {
    const expected = Object.fromEntries(Object.entries(COPIED).map(([role, name]) => [role, THEMES[theme][name]]))
    expect(SCREENSHOT_PALETTES[theme]).toEqual(expected)
    expect(THEME_PREVIEW[theme]).toEqual([
      expected.bg, expected.surface, expected.text, expected.accent, expected.success, expected.warning, expected.error,
    ])
  })
})
