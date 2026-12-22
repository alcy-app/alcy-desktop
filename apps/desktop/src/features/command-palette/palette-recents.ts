const MAX_RECENTS = 5

/** Recents hold item ids of one workspace, on this machine only. */
export function paletteRecentsStorageKey(workspaceRootPath: string): string {
  return `alcy:command-palette:recents:${workspaceRootPath}`
}

export function loadPaletteRecents(workspaceRootPath: string): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(paletteRecentsStorageKey(workspaceRootPath)) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter((id): id is string => typeof id === 'string').slice(0, MAX_RECENTS)
  } catch {
    // Unavailable storage or invalid content: start without recents.
    return []
  }
}

export function rememberPaletteItem(workspaceRootPath: string, id: string): void {
  const recents = [id, ...loadPaletteRecents(workspaceRootPath).filter((other) => other !== id)].slice(0, MAX_RECENTS)
  try {
    window.localStorage.setItem(paletteRecentsStorageKey(workspaceRootPath), JSON.stringify(recents))
  } catch {
    // Without storage the palette just opens without recents.
  }
}
