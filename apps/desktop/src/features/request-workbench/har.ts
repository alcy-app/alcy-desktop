import type { Cookie, ResponseHeader } from '../../bindings/execute-graphql-request'
import type { ConsoleEntry } from './use-console-state'

const HAR_CREATOR = { name: 'Alcy', version: '1.0' }

function harHeaders(headers: ResponseHeader[]) {
  return headers.map(({ name, value }) => ({ name, value }))
}

function harCookies(cookies: Cookie[]) {
  return cookies.map((cookie) => ({
    name: cookie.name,
    value: cookie.value,
    ...(cookie.path ? { path: cookie.path } : {}),
    ...(cookie.domain ? { domain: cookie.domain } : {}),
    ...(cookie.expires ? { expires: cookie.expires } : {}),
    httpOnly: cookie.httpOnly,
    secure: cookie.secure,
  }))
}

function headerValue(headers: ResponseHeader[], name: string): string | undefined {
  return headers.find((header) => header.name.toLowerCase() === name.toLowerCase())?.value
}

/** `remoteAddress` comes as `ip:port`; HAR expects the IP only. */
function ipOf(address: string): string {
  const bracketed = address.match(/^\[(.+)\]:\d+$/)
  if (bracketed) return bracketed[1]
  return /^[^:]+:\d+$/.test(address) ? address.slice(0, address.lastIndexOf(':')) : address
}

/** `httpVersion` is required by HAR; the backend may return it empty. */
function httpVersionOf(detail: ConsoleEntry['detail']): string {
  return detail?.connection.httpVersion || 'HTTP/1.1'
}

/** HAR measures `size`/`bodySize` in bytes, not characters. */
function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

function queryString(url: string) {
  try {
    return Array.from(new URL(url).searchParams, ([name, value]) => ({ name, value }))
  } catch {
    return []
  }
}

function harEntry(entry: ConsoleEntry) {
  const { detail } = entry
  const url = detail?.finalUrl ?? entry.endpointUrl
  const durationMs = detail?.durationMs ?? entry.durationMs ?? 0
  const waitMs = detail?.waitingMs ?? 0
  const requestHeaders = detail?.requestHeaders ?? []

  const request = {
    method: (detail?.method ?? 'POST').toUpperCase(),
    url,
    httpVersion: httpVersionOf(detail),
    cookies: [],
    headers: harHeaders(requestHeaders),
    queryString: queryString(url),
    ...(detail?.requestBody
      ? {
          postData: {
            mimeType: headerValue(requestHeaders, 'content-type') ?? 'application/json',
            text: detail.requestBody,
          },
        }
      : {}),
    headersSize: -1,
    bodySize: detail ? byteLength(detail.requestBody) : -1,
  }

  let content: { size: number; mimeType: string; text?: string; encoding?: string; comment?: string }
  if (detail) {
    const mimeType = headerValue(detail.responseHeaders, 'content-type') ?? ''
    if (detail.body.kind === 'inline') {
      content = {
        size: detail.responseSizeBytes ?? byteLength(detail.body.body),
        mimeType,
        text: detail.body.body,
        ...(detail.bodyEncoding === 'base64' ? { encoding: 'base64' } : {}),
        // Flow calls arrive with only the start of large bodies.
        ...(detail.truncated ? { comment: 'Body truncated: only the start was recorded.' } : {}),
      }
    } else {
      content = {
        size: detail.body.totalBytes,
        mimeType,
        text: detail.body.preview,
        ...(detail.bodyEncoding === 'base64' ? { encoding: 'base64' } : {}),
        comment: 'Body truncated: only the preview was recorded.',
      }
    }
  } else {
    content = { size: 0, mimeType: '' }
  }

  const response = {
    status: detail ? (entry.statusCode ?? 0) : 0,
    statusText: detail?.statusText ?? '',
    httpVersion: httpVersionOf(detail),
    cookies: harCookies(detail?.cookies ?? []),
    headers: harHeaders(detail?.responseHeaders ?? []),
    content,
    redirectURL: '',
    headersSize: -1,
    bodySize: content.size,
    ...(detail ? {} : { comment: entry.errorKind ?? 'error' }),
  }

  return {
    startedDateTime: new Date(entry.executedAtMs).toISOString(),
    time: durationMs,
    request,
    response,
    cache: {},
    timings: detail?.timings
      ? {
          blocked: detail.timings.blocked ?? -1,
          dns: detail.timings.dns ?? -1,
          connect: detail.timings.connect ?? -1,
          ssl: detail.timings.ssl ?? -1,
          send: detail.timings.send ?? 0,
          wait: detail.timings.wait ?? 0,
          receive: detail.timings.receive ?? 0,
        }
      : {
          send: 0,
          wait: waitMs,
          receive: Math.max(durationMs - waitMs, 0),
        },
    ...(detail?.connection.remoteAddress ? { serverIPAddress: ipOf(detail.connection.remoteAddress) } : {}),
  }
}

/** Serialize recorded entries as HAR 1.2. Expects chronological order. */
export function buildHar(entries: ConsoleEntry[]): string {
  return JSON.stringify(
    { log: { version: '1.2', creator: HAR_CREATOR, entries: entries.map(harEntry) } },
    null,
    2,
  )
}
