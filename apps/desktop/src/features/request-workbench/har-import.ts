import type { HarArchive, HarArchiveEntry, HarTimings } from '../../bindings/read-har-archive'
import type { RecordedEntryInput } from './har-redaction'

/** Extensions the recorder panel opens when dropped on it; the content, not
 * the extension, decides whether the file is a HAR. */
const HAR_FILE_EXTENSIONS = ['.har', '.json']

export function isHarDropPath(path: string): boolean {
  const lower = path.toLowerCase()
  return HAR_FILE_EXTENSIONS.some((extension) => lower.endsWith(extension))
}

/** Time to first byte: every phase before `receive`. HAR `wait` alone is
 * only the server's think time, while recorded calls measure TTFB. */
function waitingMsOf(timings: HarTimings): number {
  const before = [timings.blocked, timings.dns, timings.connect, timings.send, timings.wait]
  return Math.round(before.reduce<number>((total, phase) => total + (phase ?? 0), 0))
}

function recordedEntry(entry: HarArchiveEntry, index: number, fileName: string, fallbackStart: number): RecordedEntryInput {
  const started = Date.parse(entry.startedDateTime)
  const durationMs = entry.timeMs === null ? null : Math.round(entry.timeMs)
  const failed = entry.status === 0
  return {
    kind: 'request',
    endpointUrl: entry.url,
    executedAtMs: Number.isNaN(started) ? fallbackStart + index : started,
    durationMs,
    outcome: failed ? 'error' : 'success',
    statusCode: failed ? null : entry.status,
    hasGraphqlErrors: false,
    errorKind: failed ? 'network' : null,
    scriptMessage: null,
    // No variables of this session were sent, but credential headers and
    // cookies are still hidden while the security preference is on.
    redaction: { sensitiveValues: [], secretHeaderNames: [] },
    importedFrom: fileName,
    detail: {
      method: entry.method,
      requestBody: entry.requestBody.text,
      durationMs: durationMs ?? 0,
      requestHeaders: entry.requestHeaders,
      cookies: entry.cookies.map((cookie) => ({ ...cookie, maxAgeSeconds: null, sameSite: null })),
      connection: {
        remoteAddress: entry.serverIpAddress,
        httpVersion: entry.httpVersion,
        tlsCertificatePresent: /^(https|wss):/i.test(entry.url),
        certificateVerificationDisabled: false,
      },
      finalUrl: null,
      waitingMs: waitingMsOf(entry.timings),
      responseHeaders: entry.responseHeaders,
      body: { kind: 'inline', body: entry.responseBody.text },
      bodyEncoding: entry.responseBody.encoding,
      truncated: entry.requestBody.truncated || entry.responseBody.truncated,
      timings: entry.timings,
      statusText: failed ? (entry.error ?? entry.statusText) : entry.statusText,
      ...(entry.responseBody.sizeBytes !== null ? { responseSizeBytes: entry.responseBody.sizeBytes } : {}),
    },
  }
}

/** The calls of an opened `.har` as recorder entries, in file order. */
export function harArchiveEntries(archive: HarArchive, now = Date.now()): RecordedEntryInput[] {
  return archive.entries.map((entry, index) => recordedEntry(entry, index, archive.fileName, now))
}
