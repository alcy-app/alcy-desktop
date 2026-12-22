import type { RecordedEntry } from './har-redaction'
import { responseSizeBytes } from './har-timing'
import { MAX_CONSOLE_BODY_CHARS, type ConsoleEntryDetail } from './use-console-state'

export const MAX_RECORDER_ENTRIES = 1000

/** Bodies the recorder keeps in memory, all calls together. Without it, a
 * thousand calls of up to 1 MB each would exhaust the WebView. */
export const MAX_RECORDER_BODY_CHARS = 64 * 1024 * 1024

/** Bodies written to disk per call, the same cap as an opened `.har`. */
export const MAX_STORED_BODY_CHARS = 256 * 1024

function responseText(detail: ConsoleEntryDetail): string {
  return detail.body.kind === 'inline' ? detail.body.body : detail.body.preview
}

function bodyChars(entry: RecordedEntry): number {
  return entry.detail ? entry.detail.requestBody.length + responseText(entry.detail).length : 0
}

/** The call with at most the first `maxChars` of each body. Cut base64 does
 * not decode, so a binary body that does not fit is left out whole. */
function withBodiesUpTo(entry: RecordedEntry, maxChars: number): RecordedEntry {
  const { detail } = entry
  if (!detail) return entry
  const response = responseText(detail)
  if (detail.requestBody.length <= maxChars && response.length <= maxChars) return entry
  const kept = response.length <= maxChars ? response : detail.bodyEncoding === 'base64' ? '' : response.slice(0, maxChars)
  return {
    ...entry,
    detail: {
      ...detail,
      requestBody: detail.requestBody.slice(0, maxChars),
      body: detail.body.kind === 'inline' ? { kind: 'inline', body: kept } : { ...detail.body, preview: kept },
      responseSizeBytes: responseSizeBytes(entry) ?? undefined,
      truncated: true,
    },
  }
}

/** Keeps the recording within its limits: the oldest calls leave past
 * `MAX_RECORDER_ENTRIES`, and past `maxBodyChars` the oldest ones keep only
 * the start of their bodies. */
export function withinRecorderLimits(entries: RecordedEntry[], maxBodyChars = MAX_RECORDER_BODY_CHARS): RecordedEntry[] {
  const kept = entries.length > MAX_RECORDER_ENTRIES ? entries.slice(entries.length - MAX_RECORDER_ENTRIES) : entries
  let excess = kept.reduce((total, entry) => total + bodyChars(entry), 0) - maxBodyChars
  if (excess <= 0) return kept
  return kept.map((entry) => {
    if (excess <= 0) return entry
    const trimmed = withBodiesUpTo(entry, MAX_CONSOLE_BODY_CHARS)
    excess -= bodyChars(entry) - bodyChars(trimmed)
    return trimmed
  })
}

/** A recorded call as written to disk. The rest of a windowed body lives in
 * the running app only, so its preview is what can be restored. */
export function storedRecorderEntry(entry: RecordedEntry): RecordedEntry {
  const { detail } = entry
  if (detail?.body.kind !== 'windowed') return withBodiesUpTo(entry, MAX_STORED_BODY_CHARS)
  const { preview, totalBytes, previewNextOffset } = detail.body
  const partial = previewNextOffset !== null
  return withBodiesUpTo(
    {
      ...entry,
      detail: {
        ...detail,
        body: { kind: 'inline', body: partial && detail.bodyEncoding === 'base64' ? '' : preview },
        responseSizeBytes: totalBytes,
        truncated: detail.truncated || partial,
      },
    },
    MAX_STORED_BODY_CHARS,
  )
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isStoredDetail(value: unknown): boolean {
  return (
    isObject(value) &&
    typeof value.method === 'string' &&
    typeof value.requestBody === 'string' &&
    Array.isArray(value.requestHeaders) &&
    Array.isArray(value.responseHeaders) &&
    Array.isArray(value.cookies) &&
    isObject(value.connection) &&
    isObject(value.body) &&
    typeof value.body.body === 'string'
  )
}

/** A call read back from disk, or `null` when it does not have the expected shape. */
export function parseStoredRecorderEntry(value: unknown): RecordedEntry | null {
  const valid =
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.endpointUrl === 'string' &&
    Number.isFinite(value.executedAtMs) &&
    isObject(value.redaction) &&
    Array.isArray(value.redaction.sensitiveValues) &&
    Array.isArray(value.redaction.secretHeaderNames) &&
    (value.detail === null || isStoredDetail(value.detail))
  return valid ? (value as unknown as RecordedEntry) : null
}
