import type { ConsoleEntry } from './use-console-state'

/** HAR phases, plus `ttfb` for calls recorded here, which measure only the
 * time to the first byte (connection included) and the download. */
export type TimingPhase = 'blocked' | 'dns' | 'connect' | 'ssl' | 'send' | 'wait' | 'ttfb' | 'receive'

export interface TimingSegment {
  phase: TimingPhase
  /** Offset from the start of the call. */
  startMs: number
  durationMs: number
}

/** Parts of a waterfall bar: setting up the connection and sending, waiting
 * for the server, receiving. */
export interface WaterfallParts {
  connection: number
  wait: number
  receive: number
}

/** Each known phase of the call, in order. In HAR, `ssl` is part of
 * `connect`, so it is drawn at the end of it without moving the cursor. */
export function timingSegments(entry: ConsoleEntry): TimingSegment[] {
  const detail = entry.detail
  if (!detail) return []
  const timings = detail.timings
  if (!timings) {
    const total = entry.durationMs ?? detail.durationMs
    const ttfb = Math.min(detail.waitingMs, total)
    return [
      { phase: 'ttfb', startMs: 0, durationMs: ttfb },
      { phase: 'receive', startMs: ttfb, durationMs: Math.max(0, total - ttfb) },
    ]
  }
  const segments: TimingSegment[] = []
  let cursor = 0
  const advance = (phase: TimingPhase, ms: number | null) => {
    if (ms === null) return
    segments.push({ phase, startMs: cursor, durationMs: ms })
    cursor += ms
  }
  advance('blocked', timings.blocked)
  advance('dns', timings.dns)
  advance('connect', timings.connect)
  if (timings.ssl !== null && timings.ssl > 0) {
    segments.push({ phase: 'ssl', startMs: Math.max(0, cursor - timings.ssl), durationMs: timings.ssl })
  }
  advance('send', timings.send)
  advance('wait', timings.wait)
  advance('receive', timings.receive)
  return segments
}

export function waterfallParts(entry: ConsoleEntry): WaterfallParts {
  const parts: WaterfallParts = { connection: 0, wait: 0, receive: 0 }
  for (const segment of timingSegments(entry)) {
    if (segment.phase === 'ssl') continue
    if (segment.phase === 'wait' || segment.phase === 'ttfb') parts.wait += segment.durationMs
    else if (segment.phase === 'receive') parts.receive += segment.durationMs
    else parts.connection += segment.durationMs
  }
  return parts
}

export interface WaterfallRange {
  startMs: number
  spanMs: number
}

/** Time span covered by `entries`, from the first start to the last end. */
export function waterfallRange(entries: readonly ConsoleEntry[]): WaterfallRange | null {
  if (entries.length === 0) return null
  let start = Infinity
  let end = -Infinity
  for (const entry of entries) {
    start = Math.min(start, entry.executedAtMs)
    end = Math.max(end, entry.executedAtMs + (entry.durationMs ?? 0))
  }
  return { startMs: start, spanMs: Math.max(end - start, 1) }
}

/** Response body size in bytes: what the `.har` declared, otherwise
 * measured from what was kept. */
export function responseSizeBytes(entry: ConsoleEntry): number | null {
  const detail = entry.detail
  if (!detail) return null
  if (detail.responseSizeBytes !== undefined) return detail.responseSizeBytes
  if (detail.body.kind === 'windowed') return detail.body.totalBytes
  if (detail.bodyEncoding === 'base64') return Math.floor((detail.body.body.replace(/=+$/, '').length * 3) / 4)
  return new TextEncoder().encode(detail.body.body).length
}
