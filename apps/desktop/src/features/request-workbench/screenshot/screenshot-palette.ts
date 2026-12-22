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
    bg: '#f4f5f8',
    surface: '#ffffff',
    surfaceRaised: '#f8f9fb',
    border: '#dfe2e8',
    borderSubtle: '#eceef2',
    text: '#2b2f3a',
    textMuted: '#626777',
    textHeading: '#14171f',
    accent: '#5b4bd6',
    accentStrong: '#4a3bc0',
    onAccent: '#ffffff',
    success: '#15763a',
    warning: '#a34a08',
    error: '#cc2222',
    info: '#1d5fd1',
  },
  dark: {
    bg: '#111216',
    surface: '#181a20',
    surfaceRaised: '#1d2027',
    border: '#2a2d35',
    borderSubtle: '#22252c',
    text: '#d9dbe2',
    textMuted: '#9296a2',
    textHeading: '#f3f4f7',
    accent: '#6c5ce4',
    accentStrong: '#a59bf7',
    onAccent: '#ffffff',
    success: '#34d399',
    warning: '#f5a524',
    error: '#f87171',
    info: '#60a5fa',
  },
}
