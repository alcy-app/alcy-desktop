import { describe, expect, it } from 'vitest'
import { responseSizeBytes, timingSegments, waterfallParts, waterfallRange } from './har-timing'
import type { ConsoleEntry, ConsoleEntryDetail } from './use-console-state'

function entry(detail: Partial<ConsoleEntryDetail> = {}, overrides: Partial<ConsoleEntry> = {}): ConsoleEntry {
  return {
    id: '1',
    kind: 'request',
    endpointUrl: 'https://api.test',
    executedAtMs: 1000,
    durationMs: 100,
    outcome: 'success',
    statusCode: 200,
    hasGraphqlErrors: false,
    errorKind: null,
    scriptMessage: null,
    detail: {
      method: 'GET',
      requestBody: '',
      durationMs: 100,
      requestHeaders: [],
      cookies: [],
      connection: { remoteAddress: null, httpVersion: 'HTTP/1.1', tlsCertificatePresent: false, certificateVerificationDisabled: false },
      finalUrl: null,
      waitingMs: 70,
      responseHeaders: [],
      body: { kind: 'inline', body: 'héllo' },
      bodyEncoding: 'text',
      ...detail,
    },
    ...overrides,
  }
}

describe('timingSegments', () => {
  it('splits a recorded call into time to first byte and download', () => {
    expect(timingSegments(entry())).toEqual([
      { phase: 'ttfb', startMs: 0, durationMs: 70 },
      { phase: 'receive', startMs: 70, durationMs: 30 },
    ])
  })

  it('lays out HAR phases in order, with TLS at the end of connect', () => {
    const segments = timingSegments(
      entry({ timings: { blocked: null, dns: 5, connect: 20, ssl: 8, send: 1, wait: 50, receive: 24 } }),
    )

    expect(segments).toEqual([
      { phase: 'dns', startMs: 0, durationMs: 5 },
      { phase: 'connect', startMs: 5, durationMs: 20 },
      { phase: 'ssl', startMs: 17, durationMs: 8 },
      { phase: 'send', startMs: 25, durationMs: 1 },
      { phase: 'wait', startMs: 26, durationMs: 50 },
      { phase: 'receive', startMs: 76, durationMs: 24 },
    ])
    expect(waterfallParts(entry({ timings: { blocked: null, dns: 5, connect: 20, ssl: 8, send: 1, wait: 50, receive: 24 } }))).toEqual({
      connection: 26,
      wait: 50,
      receive: 24,
    })
  })

  it('has nothing for calls without detail', () => {
    expect(timingSegments(entry({}, { detail: null }))).toEqual([])
  })
})

describe('waterfallRange', () => {
  it('covers the first start to the last end', () => {
    expect(waterfallRange([entry(), entry({}, { executedAtMs: 1500, durationMs: 300 })])).toEqual({ startMs: 1000, spanMs: 800 })
    expect(waterfallRange([])).toBeNull()
  })
})

describe('responseSizeBytes', () => {
  it('prefers the size the .har declared and measures bytes otherwise', () => {
    expect(responseSizeBytes(entry({ responseSizeBytes: 4000 }))).toBe(4000)
    expect(responseSizeBytes(entry())).toBe(6)
    expect(responseSizeBytes(entry({ body: { kind: 'inline', body: 'AAEC' }, bodyEncoding: 'base64' }))).toBe(3)
  })
})
