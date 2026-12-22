import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runBeforeExit } from '../../shared/app-lifecycle/before-exit'
import type { RecordedEntryInput } from './har-redaction'
import { useRecorderState } from './use-recorder-state'

const session = vi.hoisted(() => ({
  open: vi.fn(),
  write: vi.fn(),
  clear: vi.fn(),
  read: vi.fn(),
  resolve: vi.fn(),
}))

vi.mock('../../bindings/har-session', () => ({
  openHarSession: session.open,
  writeHarSession: session.write,
  clearHarSession: session.clear,
  readInterruptedHarSession: session.read,
  resolveInterruptedHarSession: session.resolve,
}))

const ROOT = '/work/api'
const done = { ok: true, value: null }
const failure = { ok: false, error: { kind: 'storage', message: 'disk full' } }

function call(url: string, executedAtMs = 1): RecordedEntryInput {
  return {
    kind: 'request',
    endpointUrl: url,
    executedAtMs,
    durationMs: 1,
    outcome: 'error',
    statusCode: null,
    hasGraphqlErrors: false,
    errorKind: 'network',
    scriptMessage: null,
    detail: null,
    redaction: { sensitiveValues: [], secretHeaderNames: [] },
  }
}

const urls = (entries: { endpointUrl: string }[]) => entries.map((entry) => entry.endpointUrl)
/** Every change written so far, in order. */
const written = () => session.write.mock.calls.flatMap(([, changes]) => changes as ({ append: { id: string; endpointUrl: string } } | { remove: string })[])

describe('useRecorderState', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    session.open.mockResolvedValue(done)
    session.write.mockResolvedValue(done)
    session.clear.mockResolvedValue(done)
    session.resolve.mockResolvedValue(done)
  })

  it('copies each recorded call to disk, and nothing while stopped', async () => {
    const { result } = renderHook(() => useRecorderState(ROOT))
    act(() => result.current.append(call('ignored')))
    act(() => result.current.start())
    act(() => {
      result.current.append(call('a'))
      result.current.append(call('b'))
    })
    act(() => result.current.remove(result.current.entries[0].id))

    await waitFor(() => expect(written()).toHaveLength(3))
    const [first, second, removal] = written()
    expect(first).toMatchObject({ append: { endpointUrl: 'a' } })
    expect(second).toMatchObject({ append: { endpointUrl: 'b' } })
    expect(removal).toEqual({ remove: (first as { append: { id: string } }).append.id })
    expect(urls(result.current.entries)).toEqual(['b'])
  })

  it('follows the recording state of the moment the call finishes', () => {
    const { result } = renderHook(() => useRecorderState(ROOT))
    const appendWhenSent = result.current.append
    act(() => result.current.start())
    act(() => appendWhenSent(call('started meanwhile')))
    act(() => result.current.stop())
    act(() => appendWhenSent(call('stopped meanwhile')))

    expect(urls(result.current.entries)).toEqual(['started meanwhile'])
  })

  it('keeps recording in memory when the disk copy fails', async () => {
    session.write.mockResolvedValue(failure)
    const { result } = renderHook(() => useRecorderState(ROOT))
    act(() => result.current.start())
    act(() => result.current.append(call('a')))
    await waitFor(() => expect(session.write).toHaveBeenCalledTimes(1))
    act(() => result.current.append(call('b')))

    await waitFor(() => expect(session.write).toHaveBeenCalledTimes(2))
    expect(urls(result.current.entries)).toEqual(['a', 'b'])
  })

  it('drops the copy on a normal exit, but not when the interface just unmounts', async () => {
    const { result, unmount } = renderHook(() => useRecorderState(ROOT))
    await runBeforeExit()
    expect(session.clear).toHaveBeenCalledWith(ROOT)

    session.clear.mockClear()
    act(() => result.current.start())
    unmount()
    await runBeforeExit()
    expect(session.clear).not.toHaveBeenCalled()
  })

  it('offers the interrupted recording and restores every page before the new calls', async () => {
    session.open.mockResolvedValue({ ok: true, value: { entries: 2, lastRecordedAtMs: 20 } })
    session.read
      .mockResolvedValueOnce({ ok: true, value: { entries: [{ ...call('old 1', 10), id: 'o1' }, { broken: true }], nextOffset: 7 } })
      .mockResolvedValueOnce({ ok: true, value: { entries: [{ ...call('old 2', 20), id: 'o2' }], nextOffset: null } })
    const onInterrupted = vi.fn()
    const { result } = renderHook(() => useRecorderState(ROOT, onInterrupted))
    await waitFor(() => expect(result.current.interrupted).toEqual({ entries: 2, lastRecordedAtMs: 20 }))
    expect(onInterrupted).toHaveBeenCalledTimes(1)
    act(() => result.current.start())
    act(() => result.current.append(call('new', 30)))

    await act(async () => expect(await result.current.restoreInterrupted()).toBe(true))

    expect(session.read.mock.calls).toEqual([[ROOT, 0], [ROOT, 7]])
    expect(session.resolve).toHaveBeenCalledWith(ROOT, true)
    expect(urls(result.current.entries)).toEqual(['old 1', 'old 2', 'new'])
    expect(result.current.interrupted).toBeNull()
  })

  it('keeps offering a recording that could not be read, and forgets a discarded one', async () => {
    session.open.mockResolvedValue({ ok: true, value: { entries: 1, lastRecordedAtMs: null } })
    session.read.mockResolvedValue(failure)
    const { result } = renderHook(() => useRecorderState(ROOT))
    await waitFor(() => expect(result.current.interrupted).not.toBeNull())

    await act(async () => expect(await result.current.restoreInterrupted()).toBe(false))
    expect(result.current.interrupted).not.toBeNull()
    expect(session.resolve).not.toHaveBeenCalled()

    await act(async () => expect(await result.current.discardInterrupted()).toBe(true))
    expect(session.resolve).toHaveBeenCalledWith(ROOT, false)
    expect(result.current.interrupted).toBeNull()
    expect(result.current.entries).toEqual([])
  })
})
