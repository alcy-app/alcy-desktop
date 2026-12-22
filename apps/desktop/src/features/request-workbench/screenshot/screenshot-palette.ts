import type { ScreenshotTheme } from './screenshot-options'

export interface ScreenshotPalette {
  bg: string
  surface: string
  surfaceRaised: string
  border: string
  borderSubtle: string
  text: string
  textMuted: string
  textHeading: string
  accent: string
  accentStrong: string
  onAccent: string
  success: string
  warning: string
  error: string
  info: string
}

export type ColorRole = keyof ScreenshotPalette

/**
 * Literal colors of each theme, named after the tokens in `tokens.css`
 * (`surfaceRaised` = `--surface-raised`). The image has its own theme,
 * independent of the app, and the light tokens live in `:root`, so they
 * cannot be read from the DOM while the app is dark. `tokens-contrast.test.ts`
 * checks that this copy matches `tokens.css`.
 */
export const SCREENSHOT_PALETTES: Record<ScreenshotTheme, ScreenshotPalette> = {
  light: {
    bg: '#f3f3f3',
    surface: '#ffffff',
    surfaceRaised: '#f8f8f8',
    border: '#e0e0e0',
    borderSubtle: '#ebebeb',
    text: '#2a2a2a',
    textMuted: '#626262',
    textHeading: '#111111',
    accent: '#1f1f1f',
    accentStrong: '#111111',
    onAccent: '#ffffff',
    success: '#15763a',
    warning: '#a34a08',
    error: '#cc2222',
    info: '#1d5fd1',
  },
  dark: {
    bg: '#111111',
    surface: '#181818',
    surfaceRaised: '#1f1f1f',
    border: '#2e2e2e',
    borderSubtle: '#242424',
    text: '#dadada',
    textMuted: '#9c9c9c',
    textHeading: '#f5f5f5',
    accent: '#ededed',
    accentStrong: '#f5f5f5',
    onAccent: '#141414',
    success: '#4cc97f',
    warning: '#eba13a',
    error: '#f47c7c',
    info: '#6ea8fe',
  },
}
