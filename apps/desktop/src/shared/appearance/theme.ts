export type Theme = 'light' | 'dark'
/** What the user picks in Settings: a theme, or whichever one the operating system uses. */
export type ThemePreference = Theme | 'system'

export const THEME_STORAGE_KEY = 'alcy:theme'
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'light'
export const THEME_PREFERENCES: ThemePreference[] = ['system', 'light', 'dark']
export const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)'

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark'
}

/** The operating system's theme, as the webview reports it; light where it cannot tell. */
export function systemTheme(): Theme {
  return typeof window.matchMedia === 'function' && window.matchMedia(SYSTEM_DARK_QUERY).matches ? 'dark' : 'light'
}

const LIGHT_PREVIEW = ['#f4f5f8', '#ffffff', '#2b2f3a', '#5b4bd6', '#15763a', '#a34a08', '#cc2222']
const DARK_PREVIEW = ['#111216', '#181a20', '#d9dbe2', '#6c5ce4', '#34d399', '#f5a524', '#f87171']

/** Literal colors of each theme for the preview in Settings. They are kept apart
 * from the CSS tokens so the card shows its theme whatever the active one is;
 * `tokens-contrast.test.ts` checks that they match `tokens.css`. The system
 * card shows half of each. */
export const THEME_PREVIEW: Record<ThemePreference, string[]> = {
  system: [...LIGHT_PREVIEW.slice(0, 4), ...DARK_PREVIEW.slice(0, 4)],
  light: LIGHT_PREVIEW,
  dark: DARK_PREVIEW,
}
