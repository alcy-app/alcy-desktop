import { useCallback, useEffect, useRef, useState } from 'react'
import {
  openHarSession,
  readInterruptedHarSession,
  resolveInterruptedHarSession,
  type InterruptedHarSession,
} from '../../bindings/har-session'
import { registerBeforeExit } from '../../shared/app-lifecycle/before-exit'
import type { RecordedEntry, RecordedEntryInput } from './har-redaction'
import { parseStoredRecorderEntry, withinRecorderLimits } from './recorder-entries'
import { createRecorderJournal, type RecorderJournal } from './recorder-journal'

async function readInterrupted(rootPath: string): Promise<RecordedEntry[] | null> {
  const entries: RecordedEntry[] = []
  let offset: number | null = 0
  while (offset !== null) {
    const page = await readInterruptedHarSession(rootPath, offset)
    if (!page.ok) return null
    entries.push(...page.value.entries.flatMap((entry) => parseStoredRecorderEntry(entry) ?? []))
    offset = page.value.nextOffset
  }
  return entries
}

function byStart(a: RecordedEntry, b: RecordedEntry): number {
  return a.executedAtMs - b.executedAtMs
}

/** Recording of calls to export as HAR. It only grows while `recording` is
 * on, or when a `.har` is opened in the panel; chronological order (oldest
 * first), unlike the console.
 *
 * Recorded calls are also copied to disk, sealed, until the app closes
 * normally. A copy found on startup means it did not: `interrupted` describes
 * it until the person restores or discards it, and `onInterrupted` is called
 * once. Calls opened from a `.har` are not copied, the file has them. */
export function useRecorderState(rootPath: string, onInterrupted?: () => void) {
  const [recording, setRecording] = useState(false)
  const [entries, setEntries] = useState<RecordedEntry[]>([])
  const [interrupted, setInterrupted] = useState<InterruptedHarSession | null>(null)
  const [restoring, setRestoring] = useState(false)
  // Read when a call finishes, not when it was sent: a recording stopped or started meanwhile counts.
  const recordingRef = useRef(false)
  const journalRef = useRef<RecorderJournal | null>(null)
  const resolvingRef = useRef(false)
  const onInterruptedRef = useRef(onInterrupted)
  useEffect(() => {
    onInterruptedRef.current = onInterrupted
  })

  useEffect(() => {
    let disposed = false
    const opened = openHarSession(rootPath).then((result) => {
      if (disposed || !result.ok || result.value === null) return
      setInterrupted(result.value)
      onInterruptedRef.current?.()
    })
    const journal = createRecorderJournal(rootPath, opened)
    journalRef.current = journal
    // Only a normal exit ends the copy. Unmounting does not: it also happens when the interface crashes.
    const unregister = registerBeforeExit(async () => {
      journal.clear()
      await journal.flush()
    })
    return () => {
      disposed = true
      unregister()
    }
  }, [rootPath])

  const setRecordingState = useCallback((value: boolean) => {
    recordingRef.current = value
    setRecording(value)
  }, [])
  const start = useCallback(() => setRecordingState(true), [setRecordingState])
  const stop = useCallback(() => setRecordingState(false), [setRecordingState])

  const clear = useCallback(() => {
    setEntries([])
    journalRef.current?.clear()
  }, [])

  const remove = useCallback((id: string) => {
    setEntries((current) => current.filter((entry) => entry.id !== id))
    journalRef.current?.remove(id)
  }, [])

  const append = useCallback((input: RecordedEntryInput) => {
    if (!recordingRef.current) return
    const entry = { ...input, id: crypto.randomUUID() }
    setEntries((current) => withinRecorderLimits([...current, entry]))
    journalRef.current?.append(entry)
  }, [])

  /** Adds calls opened from a `.har`, whether recording or not, merged by
   * start time with what is already in the panel. */
  const importEntries = useCallback((batch: readonly RecordedEntryInput[]) => {
    if (batch.length === 0) return
    const added = batch.map((entry) => ({ ...entry, id: crypto.randomUUID() }))
    setEntries((current) => withinRecorderLimits([...current, ...added].sort(byStart)))
  }, [])

  /** Brings the interrupted recording back to the panel. `false` when it could not be read; it stays available. */
  const restoreInterrupted = useCallback(async (): Promise<boolean> => {
    if (resolvingRef.current) return true
    resolvingRef.current = true
    setRestoring(true)
    try {
      const restored = await readInterrupted(rootPath)
      if (restored === null) return false
      const resolved = await resolveInterruptedHarSession(rootPath, true)
      if (!resolved.ok) return false
      setEntries((current) => withinRecorderLimits([...restored, ...current].sort(byStart)))
      setInterrupted(null)
      return true
    } finally {
      resolvingRef.current = false
      setRestoring(false)
    }
  }, [rootPath])

  const discardInterrupted = useCallback(async (): Promise<boolean> => {
    if (resolvingRef.current) return true
    resolvingRef.current = true
    try {
      const resolved = await resolveInterruptedHarSession(rootPath, false)
      if (resolved.ok) setInterrupted(null)
      return resolved.ok
    } finally {
      resolvingRef.current = false
    }
  }, [rootPath])

  return {
    recording,
    entries,
    interrupted,
    restoring,
    start,
    stop,
    clear,
    remove,
    append,
    importEntries,
    restoreInterrupted,
    discardInterrupted,
  }
}
