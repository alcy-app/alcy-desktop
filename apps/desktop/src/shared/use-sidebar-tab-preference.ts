import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'alcy:always-open-sidebar-item-in-new-tab'
const CHANGE_EVENT = `${STORAGE_KEY}:change`
let sessionValue = false

function readPreference(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'true'
  } catch {
    return sessionValue
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange)
    window.removeEventListener('storage', onChange)
  }
}

function setAlwaysOpenInNewTab(enabled: boolean) {
  sessionValue = enabled
  try {
    window.localStorage.setItem(STORAGE_KEY, String(enabled))
  } catch {
    // Keep the presentation preference for this session if storage is unavailable.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

/** Machine-local presentation preference, shared by settings and tab navigation. */
export function useSidebarTabPreference() {
  const alwaysOpenInNewTab = useSyncExternalStore(subscribe, readPreference)
  return { alwaysOpenInNewTab, setAlwaysOpenInNewTab }
}
