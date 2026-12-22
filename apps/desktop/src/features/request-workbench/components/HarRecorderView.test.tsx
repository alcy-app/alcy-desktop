import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileDropEvent } from '../../../bindings/on-file-drop'
import { fireEvent, render, screen, waitFor, within } from '../../../test-utils'
import type { ConsoleEntry } from '../use-console-state'
import { HarRecorderView, type HarRecorderControls } from './HarRecorderView'

let dropHandler: ((event: FileDropEvent) => void) | undefined

vi.mock('../../../bindings/on-file-drop', () => ({
  onFileDrop: (handler: (event: FileDropEvent) => void) => {
    dropHandler = handler
    return Promise.resolve(() => {})
  },
}))

function importedEntry(): ConsoleEntry & { importedFrom: string } {
  return {
    id: 'imported',
    kind: 'request',
    endpointUrl: 'https://api.test/users',
    executedAtMs: Date.UTC(2026, 9, 15, 10),
    durationMs: 100,
    outcome: 'success',
    statusCode: 201,
    hasGraphqlErrors: false,
    errorKind: null,
    scriptMessage: null,
    importedFrom: 'session.har',
    detail: {
      method: 'POST',
      requestBody: '',
      durationMs: 100,
      requestHeaders: [],
      cookies: [],
      connection: { remoteAddress: '10.0.0.1', httpVersion: 'HTTP/2', tlsCertificatePresent: true, certificateVerificationDisabled: false },
      finalUrl: null,
      waitingMs: 76,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
      body: { kind: 'inline', body: '{}' },
      bodyEncoding: 'text',
      statusText: 'Created',
      responseSizeBytes: 4000,
      timings: { blocked: null, dns: 5, connect: 20, ssl: 8, send: 1, wait: 50, receive: 24 },
    },
  }
}

function controls(overrides: Partial<HarRecorderControls> = {}): HarRecorderControls {
  return {
    recording: false,
    exporting: false,
    importing: false,
    redactingSensitive: true,
    entries: [],
    onStart: vi.fn(),
    onStop: vi.fn(),
    onClear: vi.fn(),
    onRemove: vi.fn(),
    onSave: vi.fn(),
    onImport: vi.fn(),
    onImportPaths: vi.fn(),
    interrupted: null,
    restoring: false,
    onRestoreInterrupted: vi.fn(),
    onDiscardInterrupted: vi.fn(),
    ...overrides,
  }
}

describe('HarRecorderView', () => {
  beforeEach(() => {
    dropHandler = undefined
  })

  it('asks what to do with a recording an unexpected close left behind', () => {
    const recorder = controls({ interrupted: { entries: 12, lastRecordedAtMs: Date.UTC(2026, 9, 15, 10) } })
    const { rerender } = render(<HarRecorderView recorder={recorder} />)

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Chamadas guardadas: 12')
    fireEvent.click(within(alert).getByRole('button', { name: 'Recuperar' }))
    expect(recorder.onRestoreInterrupted).toHaveBeenCalledTimes(1)
    fireEvent.click(within(alert).getByRole('button', { name: 'Descartar' }))
    expect(recorder.onDiscardInterrupted).toHaveBeenCalledTimes(1)

    rerender(<HarRecorderView recorder={{ ...recorder, restoring: true }} />)
    expect(within(screen.getByRole('alert')).getByRole('button', { name: 'Descartar' })).toBeDisabled()
    rerender(<HarRecorderView recorder={{ ...recorder, interrupted: null }} />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('opens a .har from the command bar and from the empty state', () => {
    const recorder = controls()
    render(<HarRecorderView recorder={recorder} />)

    const buttons = screen.getAllByRole('button', { name: /Abrir .har/ })
    expect(buttons).toHaveLength(2)
    fireEvent.click(buttons[1])

    expect(recorder.onImport).toHaveBeenCalledTimes(1)
  })

  it('offers to open files dropped on the panel only in the panel', async () => {
    const recorder = controls()
    const { container } = render(<HarRecorderView recorder={recorder} />)
    await waitFor(() => expect(dropHandler).toBeDefined())
    const panel = container.querySelector<HTMLElement>('[data-file-drop-target="har-recorder"]')
    expect(panel).not.toBeNull()
    vi.spyOn(panel as HTMLElement, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 800, 300))

    act(() => dropHandler?.({ type: 'enter', paths: ['/tmp/session.har'], position: { x: 50, y: 20 } }))
    expect(screen.queryByText('Solte para abrir no Gravador HAR')).not.toBeInTheDocument()

    act(() => dropHandler?.({ type: 'over', position: { x: 50, y: 150 } }))
    expect(screen.getByText('Solte para abrir no Gravador HAR')).toBeInTheDocument()

    act(() => dropHandler?.({ type: 'drop', paths: ['/tmp/session.har', '/tmp/photo.png'], position: { x: 50, y: 150 } }))
    expect(recorder.onImportPaths).toHaveBeenCalledWith(['/tmp/session.har'])
    expect(screen.queryByText('Solte para abrir no Gravador HAR')).not.toBeInTheDocument()
  })

  it('ignores drops outside the panel', async () => {
    const recorder = controls()
    render(<HarRecorderView recorder={recorder} />)
    await waitFor(() => expect(dropHandler).toBeDefined())

    act(() => dropHandler?.({ type: 'drop', paths: ['/tmp/session.har'], position: { x: 5000, y: 5000 } }))

    expect(recorder.onImportPaths).not.toHaveBeenCalled()
  })

  it('shows where an opened call came from and each of its phases', () => {
    render(<HarRecorderView recorder={controls({ entries: [importedEntry()] })} />)

    fireEvent.click(screen.getByRole('button', { name: /api.test\/users/ }))
    const inspector = screen.getByLabelText('Inspetor da captura HAR')
    expect(within(inspector).getByText('Aberto de session.har')).toBeInTheDocument()
    expect(within(inspector).getByText('201 Created')).toBeInTheDocument()
    expect(within(inspector).getByText('application/json')).toBeInTheDocument()
    expect(within(inspector).getByText('4.0 KB')).toBeInTheDocument()

    fireEvent.click(within(inspector).getByRole('tab', { name: 'Tempo' }))
    const phases = within(inspector).getByRole('list', { name: 'Fases da chamada' })
    expect(within(phases).getByText('DNS')).toBeInTheDocument()
    expect(within(phases).getByText('TLS')).toBeInTheDocument()
    expect(within(phases).getByText('50 ms')).toBeInTheDocument()
    expect(within(phases).getByText('Total').closest('li')).toHaveTextContent('100 ms')
  })
})
