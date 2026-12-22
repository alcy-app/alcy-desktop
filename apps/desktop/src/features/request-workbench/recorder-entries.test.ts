import { describe, expect, it } from 'vitest'
import type { RecordedEntry } from './har-redaction'
import { MAX_RECORDER_ENTRIES, MAX_STORED_BODY_CHARS, parseStoredRecorderEntry, storedRecorderEntry, withinRecorderLimits } from './recorder-entries'
import { MAX_CONSOLE_BODY_CHARS, type ConsoleEntryDetail } from './use-console-state'

function recorded(id: string, detail: Partial<ConsoleEntryDetail> = {}): RecordedEntry {
  return {
    id,
    kind: 'request',
    endpointUrl: 'https://api.test',
    executedAtMs: 0,
    durationMs: 1,
    outcome: 'success',
    statusCode: 200,
    hasGraphqlErrors: false,
    errorKind: null,
    scriptMessage: null,
    redaction: { sensitiveValues: [], secretHeaderNames: [] },
    detail: {
      method: 'get',
      requestBody: '',
      durationMs: 1,
      requestHeaders: [],
      cookies: [],
      connection: { remoteAddress: null, httpVersion: '', tlsCertificatePresent: false, certificateVerificationDisabled: false },
      finalUrl: null,
      waitingMs: 0,
      responseHeaders: [],
      body: { kind: 'inline', body: '' },
      bodyEncoding: 'text',
      ...detail,
    },
  }
}

const inline = (length: number) => ({ kind: 'inline' as const, body: 'x'.repeat(length) })

describe('withinRecorderLimits', () => {
  it('drops the oldest calls past the entry limit', () => {
    const entries = Array.from({ length: MAX_RECORDER_ENTRIES + 2 }, (_, index) => recorded(String(index)))

    const kept = withinRecorderLimits(entries)

    expect(kept).toHaveLength(MAX_RECORDER_ENTRIES)
    expect(kept[0].id).toBe('2')
  })

  it('cuts the oldest bodies past the memory budget and keeps the newest whole', () => {
    const size = MAX_CONSOLE_BODY_CHARS * 2
    const entries = [recorded('old', { body: inline(size) }), recorded('mid', { body: inline(size) }), recorded('new', { body: inline(size) })]

    const kept = withinRecorderLimits(entries, size * 2)

    expect(kept.map((entry) => entry.detail?.truncated ?? false)).toEqual([true, true, false])
    expect(kept[0].detail?.body).toEqual(inline(MAX_CONSOLE_BODY_CHARS))
    expect(kept[0].detail?.responseSizeBytes).toBe(size)
    expect(kept[2]).toBe(entries[2])
  })
})

describe('storedRecorderEntry', () => {
  it('writes a call that fits as it is', () => {
    const entry = recorded('a', { requestBody: '{}', body: inline(10) })
    expect(storedRecorderEntry(entry)).toBe(entry)
  })

  it('cuts large text and leaves out a binary body that does not fit', () => {
    const large = inline(MAX_STORED_BODY_CHARS + 1)

    expect(storedRecorderEntry(recorded('a', { body: large })).detail).toMatchObject({ body: inline(MAX_STORED_BODY_CHARS), truncated: true })
    expect(storedRecorderEntry(recorded('b', { body: large, bodyEncoding: 'base64' })).detail).toMatchObject({ body: inline(0), truncated: true })
  })

  it('keeps the preview of a windowed body, whose handle dies with the app', () => {
    const stored = storedRecorderEntry(
      recorded('a', { body: { kind: 'windowed', handle: 'h', totalBytes: 5000, preview: 'abc', previewNextOffset: 3 } }),
    )

    expect(stored.detail).toMatchObject({ body: { kind: 'inline', body: 'abc' }, responseSizeBytes: 5000, truncated: true })
  })
})

describe('parseStoredRecorderEntry', () => {
  it('reads back a stored call, with or without a response', () => {
    const entry = recorded('a', { body: inline(3) })
    const failed = { ...entry, detail: null }

    expect(parseStoredRecorderEntry(JSON.parse(JSON.stringify(storedRecorderEntry(entry))))).toEqual(entry)
    expect(parseStoredRecorderEntry(failed)).toEqual(failed)
  })

  it('refuses anything that would not render', () => {
    const entry = recorded('a')
    for (const broken of [null, 'text', {}, { ...entry, executedAtMs: 'now' }, { ...entry, redaction: undefined }, { ...entry, detail: { method: 'get' } }]) {
      expect(parseStoredRecorderEntry(broken)).toBeNull()
    }
  })
})
