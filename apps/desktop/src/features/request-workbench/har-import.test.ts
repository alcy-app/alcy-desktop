import { describe, expect, it } from 'vitest'
import type { HarArchive, HarArchiveEntry } from '../../bindings/read-har-archive'
import { harArchiveEntries, isHarDropPath } from './har-import'

function archiveEntry(overrides: Partial<HarArchiveEntry> = {}): HarArchiveEntry {
  return {
    startedDateTime: '2026-10-15T10:00:00.000Z',
    timeMs: 120.4,
    method: 'POST',
    url: 'https://api.test/users',
    httpVersion: 'HTTP/2',
    requestHeaders: [{ name: 'Authorization', value: 'Bearer abc' }],
    requestBody: { text: '{"a":1}', encoding: 'text', mimeType: 'application/json', sizeBytes: 7, truncated: false },
    status: 201,
    statusText: 'Created',
    responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
    cookies: [{ name: 'sid', value: '1', domain: null, path: '/', expires: null, httpOnly: true, secure: true }],
    responseBody: { text: '{"ok":true}', encoding: 'text', mimeType: 'application/json', sizeBytes: 4000, truncated: false },
    serverIpAddress: '10.0.0.1',
    timings: { blocked: 1, dns: 2, connect: 10, ssl: 6, send: 1, wait: 90, receive: 16 },
    error: null,
    ...overrides,
  }
}

function archive(entries: HarArchiveEntry[]): HarArchive {
  return { fileName: 'session.har', creator: 'Browser', omittedEntries: 0, entries }
}

describe('harArchiveEntries', () => {
  it('turns each call into a recorder entry tagged with its file', () => {
    const [entry] = harArchiveEntries(archive([archiveEntry()]))

    expect(entry).toMatchObject({
      kind: 'request',
      endpointUrl: 'https://api.test/users',
      executedAtMs: Date.UTC(2026, 9, 15, 10),
      durationMs: 120,
      outcome: 'success',
      statusCode: 201,
      importedFrom: 'session.har',
      redaction: { sensitiveValues: [], secretHeaderNames: [] },
    })
    expect(entry.detail).toMatchObject({
      method: 'POST',
      requestBody: '{"a":1}',
      statusText: 'Created',
      responseSizeBytes: 4000,
      body: { kind: 'inline', body: '{"ok":true}' },
      connection: { remoteAddress: '10.0.0.1', httpVersion: 'HTTP/2', tlsCertificatePresent: true },
      // Time to first byte: every phase before receive (ssl is inside connect).
      waitingMs: 104,
    })
    expect(entry.detail?.cookies[0]).toMatchObject({ name: 'sid', maxAgeSeconds: null, sameSite: null })
  })

  it('marks calls without a response as network failures', () => {
    const [entry] = harArchiveEntries(archive([archiveEntry({ status: 0, error: 'net::ERR_FAILED', timeMs: null })]))

    expect(entry).toMatchObject({ outcome: 'error', statusCode: null, errorKind: 'network', durationMs: null })
    expect(entry.detail?.statusText).toBe('net::ERR_FAILED')
  })

  it('keeps file order when the start time is missing', () => {
    const entries = harArchiveEntries(archive([archiveEntry({ startedDateTime: '' }), archiveEntry({ startedDateTime: '' })]), 1000)

    expect(entries.map((entry) => entry.executedAtMs)).toEqual([1000, 1001])
  })

  it('flags bodies the file or the backend cut', () => {
    const [entry] = harArchiveEntries(
      archive([archiveEntry({ responseBody: { text: '', encoding: 'base64', mimeType: 'image/png', sizeBytes: 9, truncated: true } })]),
    )

    expect(entry.detail).toMatchObject({ truncated: true, bodyEncoding: 'base64' })
  })
})

describe('isHarDropPath', () => {
  it('accepts .har and .json files', () => {
    expect(isHarDropPath('/tmp/Session.HAR')).toBe(true)
    expect(isHarDropPath('C:\\captures\\site.json')).toBe(true)
    expect(isHarDropPath('/tmp/image.png')).toBe(false)
  })
})
