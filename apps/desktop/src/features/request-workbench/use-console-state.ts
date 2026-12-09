import type { GrpcCommandError } from '../../bindings/load-grpc-schema'
import type { HarTimings } from '../../bindings/read-har-archive'
import { useCallback, useState } from 'react'
import type {
  ConnectionInfo,
  Cookie,
  ExecuteGraphqlRequestError,
  ResponseBodyEncoding,
  ResponseBodyOutput,
  ResponseHeader,
} from '../../bindings/execute-graphql-request'

const MAX_ENTRIES = 200

/**
 * Cap on the bodies (request and text response) kept per console entry.
 * With up to `MAX_ENTRIES` entries and inline bodies of up to 1 MB, the
 * console alone could hold hundreds of MB of old responses. The HAR recorder
 * does not go through here and keeps the full body.
 */
export const MAX_CONSOLE_BODY_CHARS = 64 * 1024

/** Data only available when the execution succeeded, used by the expanded
 * section of each console row (Network/Request Headers/Cookies/Response
 * Headers/Response Body/Raw). Kept apart from `ConsoleEntry` because a failed
 * execution never has any of it. */
export interface ConsoleEntryDetail {
  method: string
  requestBody: string
  durationMs: number
  requestHeaders: ResponseHeader[]
  cookies: Cookie[]
  connection: ConnectionInfo
  finalUrl: string | null
  waitingMs: number
  responseHeaders: ResponseHeader[]
  body: ResponseBodyOutput
  bodyEncoding: ResponseBodyEncoding
  /** One of the bodies was kept only in part (past `MAX_CONSOLE_BODY_CHARS`, or cut in the `.har` it came from). */
  truncated?: boolean
  /** Every HAR phase, known only for calls opened from a `.har`; recorded calls know `waitingMs` and `durationMs`. */
  timings?: HarTimings
  statusText?: string
  /** Response body size the `.har` declares, also when only the start of it was kept. */
  responseSizeBytes?: number
}

function capConsoleDetail(detail: ConsoleEntryDetail): ConsoleEntryDetail {
  const requestTooLong = detail.requestBody.length > MAX_CONSOLE_BODY_CHARS
  // Cut base64 does not decode: inline images stay whole.
  const responseTooLong =
    detail.bodyEncoding === 'text' && detail.body.kind === 'inline' && detail.body.body.length > MAX_CONSOLE_BODY_CHARS
  if (!requestTooLong && !responseTooLong) return detail
  return {
    ...detail,
    requestBody: requestTooLong ? detail.requestBody.slice(0, MAX_CONSOLE_BODY_CHARS) : detail.requestBody,
    body:
      responseTooLong && detail.body.kind === 'inline'
        ? { kind: 'inline', body: detail.body.body.slice(0, MAX_CONSOLE_BODY_CHARS) }
        : detail.body,
    truncated: true,
  }
}

export interface ConsoleEntry {
  id: string
  /** `request`: one execution; `script`: one event per `al.console.log` (or
   * per script failure) of the execution (`endpointUrl` is the request's). */
  kind: 'request' | 'script'
  endpointUrl: string
  executedAtMs: number
  durationMs: number | null
  outcome: 'success' | 'error'
  statusCode: number | null
  hasGraphqlErrors: boolean
  errorKind: ExecuteGraphqlRequestError['kind'] | GrpcCommandError['kind'] | null
  /** Only on `script` events: the logged message, or the script failure when `outcome` is `error`. */
  scriptMessage: string | null
  detail: ConsoleEntryDetail | null
}

export type ConsoleEntryInput = Omit<ConsoleEntry, 'id'>

/** In-memory log of the requests sent in this session, for the app's devtools
 * console. Deliberately ephemeral (not saved to disk), unlike the history
 * (`use-history-state.ts`), which is curated and survives restarts. */
export function useConsoleState() {
  const [entries, setEntries] = useState<ConsoleEntry[]>([])

  /** Appends several entries in one update (e.g. the steps of a run, batched per frame). */
  const appendMany = useCallback((batch: readonly ConsoleEntryInput[]) => {
    if (batch.length === 0) return
    setEntries((current) => {
      const added = batch.map((entry) => ({ ...entry, detail: entry.detail && capConsoleDetail(entry.detail), id: crypto.randomUUID() }))
      const next = [...current, ...added]
      return next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next
    })
  }, [])

  const append = useCallback((entry: ConsoleEntryInput) => {
    appendMany([entry])
  }, [appendMany])

  const clear = useCallback(() => {
    setEntries([])
  }, [])

  const remove = useCallback((id: string) => {
    setEntries((current) => current.filter((entry) => entry.id !== id))
  }, [])

  return { entries, append, appendMany, clear, remove }
}
