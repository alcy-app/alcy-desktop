import { clearHarSession, writeHarSession, type HarSessionChange } from '../../bindings/har-session'
import { logger } from '../../shared/logging/logger'
import type { RecordedEntry } from './har-redaction'
import { storedRecorderEntry } from './recorder-entries'

/** Text sent per write, so a burst of calls (a flow) goes in small batches. */
const BATCH_CHARS = 1024 * 1024

type Operation = { type: 'append'; entry: RecordedEntry } | { type: 'remove'; id: string } | { type: 'clear' }

export interface RecorderJournal {
  append: (entry: RecordedEntry) => void
  remove: (id: string) => void
  /** The recording ended, or was emptied: nothing of it is offered later. */
  clear: () => void
  /** Resolves once everything asked so far is on disk. */
  flush: () => Promise<void>
}

/** Copies the recording to disk as it grows, one write at a time and in
 * order. A failed write only costs the recovery of those calls: the recording
 * itself goes on in memory. `ready` delays the first write. */
export function createRecorderJournal(rootPath: string, ready: Promise<unknown>): RecorderJournal {
  let pending: Operation[] = []
  let running: Promise<void> | null = null

  const nextBatch = (): HarSessionChange[] => {
    const changes: HarSessionChange[] = []
    let chars = 0
    while (pending.length > 0 && pending[0].type !== 'clear' && chars < BATCH_CHARS) {
      const operation = pending.shift() as Exclude<Operation, { type: 'clear' }>
      if (operation.type === 'remove') {
        changes.push({ remove: operation.id })
        continue
      }
      const entry = storedRecorderEntry(operation.entry)
      changes.push({ append: entry })
      if (entry.detail?.body.kind === 'inline') chars += entry.detail.requestBody.length + entry.detail.body.body.length
    }
    return changes
  }

  const drain = async () => {
    await ready
    while (pending.length > 0) {
      const clearing = pending[0].type === 'clear'
      if (clearing) pending.shift()
      const result = await (clearing ? clearHarSession(rootPath) : writeHarSession(rootPath, nextBatch()))
      if (!result.ok) logger.warn('har', 'the recording was not saved for recovery', result.error.kind)
    }
    running = null
  }

  const enqueue = (operation: Operation) => {
    pending.push(operation)
    running ??= drain()
  }

  return {
    append: (entry) => enqueue({ type: 'append', entry }),
    remove: (id) => enqueue({ type: 'remove', id }),
    clear: () => {
      pending = []
      enqueue({ type: 'clear' })
    },
    flush: async () => {
      await running
    },
  }
}
