import { invoke } from '@tauri-apps/api/core'
import type { ResponseBodyEncoding } from './execute-graphql-request'
import { pickPath } from './pick-paths'

export interface HarNameValue {
  name: string
  value: string
}

export interface HarCookie {
  name: string
  value: string
  domain: string | null
  path: string | null
  expires: string | null
  httpOnly: boolean
  secure: boolean
}

export interface HarBody {
  text: string
  encoding: ResponseBodyEncoding
  mimeType: string
  /** Size the file declares, even when only the start of the body came back. */
  sizeBytes: number | null
  truncated: boolean
}

/** HAR phases in milliseconds; `null` when the file does not know them. */
export interface HarTimings {
  blocked: number | null
  dns: number | null
  connect: number | null
  ssl: number | null
  send: number | null
  wait: number | null
  receive: number | null
}

export interface HarArchiveEntry {
  /** ISO 8601, as written in the file. */
  startedDateTime: string
  timeMs: number | null
  method: string
  url: string
  httpVersion: string
  requestHeaders: HarNameValue[]
  requestBody: HarBody
  /** `0` when the call got no response. */
  status: number
  statusText: string
  responseHeaders: HarNameValue[]
  cookies: HarCookie[]
  responseBody: HarBody
  serverIpAddress: string | null
  timings: HarTimings
  error: string | null
}

export interface HarArchive {
  fileName: string
  creator: string | null
  /** Entries left out: past the recorder's cap or without a URL. */
  omittedEntries: number
  entries: HarArchiveEntry[]
}

export type ReadHarArchiveError =
  | { kind: 'notHar'; message: string }
  | { kind: 'tooLarge'; limitBytes: number }
  | { kind: 'file'; message: string }

export type ReadHarArchiveResult = { ok: true; archive: HarArchive } | { ok: false; error: ReadHarArchiveError }

/** Reads a `.har` picked in `pickHarFile` or dropped on the window, bounded
 * by the backend (entries and body sizes). */
export async function readHarArchive(path: string): Promise<ReadHarArchiveResult> {
  try {
    const archive = await invoke<HarArchive>('read_har_archive', { input: { path } })
    return { ok: true, archive }
  } catch (error) {
    return { ok: false, error: error as ReadHarArchiveError }
  }
}

/** Opens the native dialog to choose a `.har`; `null` when cancelled. */
export function pickHarFile(): Promise<string | null> {
  return pickPath({ filters: [{ name: 'HAR', extensions: ['har', 'json'] }] })
}
