import { useCallback, useState } from 'react'
import type { RecordedEntry, RecordedEntryInput } from './har-redaction'

export const MAX_RECORDER_ENTRIES = 1000

function capped(entries: RecordedEntry[]): RecordedEntry[] {
  return entries.length > MAX_RECORDER_ENTRIES ? entries.slice(entries.length - MAX_RECORDER_ENTRIES) : entries
}

/** In-memory recording of calls to export as HAR. It only grows while
 * `recording` is on, or when a `.har` is opened in the panel; chronological
 * order (oldest first), unlike the console. */
export function useRecorderState() {
  const [recording, setRecording] = useState(false)
  const [entries, setEntries] = useState<RecordedEntry[]>([])

  const start = useCallback(() => setRecording(true), [])
  const stop = useCallback(() => setRecording(false), [])
  const clear = useCallback(() => setEntries([]), [])

  const remove = useCallback((id: string) => {
    setEntries((current) => current.filter((entry) => entry.id !== id))
  }, [])

  const append = useCallback(
    (entry: RecordedEntryInput) => {
      if (!recording) return
      setEntries((current) => capped([...current, { ...entry, id: crypto.randomUUID() }]))
    },
    [recording],
  )

  /** Adds calls opened from a `.har`, whether recording or not, merged by
   * start time with what is already in the panel. */
  const importEntries = useCallback((batch: readonly RecordedEntryInput[]) => {
    if (batch.length === 0) return
    setEntries((current) =>
      capped(
        [...current, ...batch.map((entry) => ({ ...entry, id: crypto.randomUUID() }))].sort(
          (a, b) => a.executedAtMs - b.executedAtMs,
        ),
      ),
    )
  }, [])

  return { recording, entries, start, stop, clear, remove, append, importEntries }
}
