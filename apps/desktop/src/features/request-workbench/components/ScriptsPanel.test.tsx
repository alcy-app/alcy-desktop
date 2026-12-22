import { closeCompletion, currentCompletions, startCompletion } from '@codemirror/autocomplete'
import { EditorView } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../../../test-utils'
import type { ExecuteRestRequestOutput } from '../../../bindings/execute-rest-request'
import { useLanguage } from '../../../shared/i18n/use-language'
import type { ExecutionState } from '../request-workbench.types'
import { ScriptsPanel } from './ScriptsPanel'

const successOutput = (overrides: Partial<ExecuteRestRequestOutput>): ExecutionState => ({
  status: 'success',
  result: {
    statusCode: 200,
    durationMs: 1,
    sizeBytes: 2,
    body: { kind: 'inline', body: '{}' },
    bodyEncoding: 'text',
    headers: [],
    requestHeaders: [],
    cookies: [],
    connection: { remoteAddress: null, httpVersion: '', tlsCertificatePresent: false, certificateVerificationDisabled: false },
    finalUrl: null,
    waitingMs: 0,
    environmentChanges: [],
    scopedChanges: [],
    scriptLogs: [],
    scriptError: null,
    testResults: [],
    ...overrides,
  },
})

function renderPanel(execution: ExecutionState = { status: 'idle' }) {
  return render(
    <ScriptsPanel
      preRequestScript="al.request.url = 'x'"
      postResponseScript="al.console.log(1)"
      onPreRequestScriptChange={vi.fn()}
      onPostResponseScriptChange={vi.fn()}
      execution={execution}
    />,
  )
}

function SwitchToEnglish() {
  const { setLanguage } = useLanguage()
  return <button type="button" onClick={() => setLanguage('en')}>English</button>
}

describe('ScriptsPanel', () => {
  it('displays the pre-request script and switches to the post-response script', () => {
    renderPanel()

    expect(screen.getByRole('textbox', { name: 'Script de pré-requisição' })).toHaveTextContent("al.request.url = 'x'")

    fireEvent.click(screen.getByRole('tab', { name: 'Pós-resposta' }))

    expect(screen.getByRole('textbox', { name: 'Script de pós-resposta' })).toHaveTextContent('al.console.log(1)')
  })

  it('localizes suggestions in both script editors when the interface switches to English', async () => {
    render(
      <>
        <SwitchToEnglish />
        <ScriptsPanel
          preRequestScript="al.requ"
          postResponseScript="al.resp"
          onPreRequestScriptChange={vi.fn()}
          onPostResponseScriptChange={vi.fn()}
          execution={{ status: 'idle' }}
        />
      </>,
    )

    async function expectCompletion(view: EditorView, label: string, detail: string, info: string) {
      view.dispatch({ selection: { anchor: view.state.doc.length } })
      startCompletion(view)
      await waitFor(() => {
        expect(currentCompletions(view.state)).toContainEqual(expect.objectContaining({ label, detail, info }))
      })
      closeCompletion(view)
    }

    const pre = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Script de pré-requisição' }))!
    await expectCompletion(pre, 'request', 'requisição', 'URL, método, corpo e headers da requisição.')

    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Pre-request script' }))).toBe(pre)
    await expectCompletion(pre, 'request', 'request', 'Request URL, method, body, and headers.')

    fireEvent.click(screen.getByRole('tab', { name: 'Post-response' }))
    const post = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Post-response script' }))!
    await expectCompletion(post, 'response', 'response', 'Received response (read-only).')
  })

  it('keeps post-response selected and displays the new document when switching tabs', () => {
    const panel = (editorKey: string, postResponseScript: string) => (
      <ScriptsPanel
        editorKey={editorKey}
        preRequestScript=""
        postResponseScript={postResponseScript}
        onPreRequestScriptChange={vi.fn()}
        onPostResponseScriptChange={vi.fn()}
        execution={{ status: 'idle' }}
      />
    )
    const { rerender } = render(panel('tab-a', 'aba A'))
    fireEvent.click(screen.getByRole('tab', { name: 'Pós-resposta' }))

    rerender(panel('tab-b', 'aba B'))

    expect(screen.getByRole('tab', { name: 'Pós-resposta' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('textbox', { name: 'Script de pós-resposta' })).toHaveTextContent('aba B')
  })

  it('shows the post-response script error alongside a successful response', () => {
    renderPanel(successOutput({ scriptError: { phase: 'postResponse', message: 'boom' } }))

    expect(screen.getByText('Erro no script: boom')).toBeInTheDocument()
  })

  it('shows the pre-request script error', () => {
    renderPanel({ status: 'error', error: { kind: 'script', phase: 'preRequest', message: 'sintaxe' } })

    expect(screen.getByText('Erro no script: sintaxe')).toBeInTheDocument()
  })

  it('shows no output when there is no error', () => {
    renderPanel(successOutput({ scriptLogs: ['ignorado aqui'] }))

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('ScriptsPanel — scripts not trusted (spec 0162)', () => {
  it('locks the editors, says why and offers to trust', () => {
    const onTrust = vi.fn()
    render(
      <ScriptsPanel
        preRequestScript="al.request.url = 'x'"
        postResponseScript=""
        onPreRequestScriptChange={vi.fn()}
        onPostResponseScriptChange={vi.fn()}
        execution={{ status: 'idle' }}
        lock={{ reason: 'collection', onTrust }}
      />,
    )

    expect(screen.getByText('Os scripts desta coleção importada não rodam até você confiar nela.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Script de pré-requisição' })).toHaveAttribute('contenteditable', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'Confiar nos scripts' }))
    expect(onTrust).toHaveBeenCalled()
  })

  it('keeps the editors editable without a lock', () => {
    renderPanel()

    expect(screen.queryByText(/não rodam até você confiar/)).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Script de pré-requisição' })).toHaveAttribute('contenteditable', 'true')
  })

  it('names the collections and folders whose scripts run in the same phase', () => {
    const onOpenInherited = vi.fn()
    render(
      <ScriptsPanel
        preRequestScript=""
        postResponseScript=""
        onPreRequestScriptChange={vi.fn()}
        onPostResponseScriptChange={vi.fn()}
        execution={{ status: 'idle' }}
        inherited={[
          { id: 'c', name: 'Loja', preRequest: true, postResponse: true },
          { id: 'f', name: 'Pedidos', preRequest: false, postResponse: true },
        ]}
        onOpenInherited={onOpenInherited}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Abrir scripts de Pedidos' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Abrir scripts de Loja' }))
    expect(onOpenInherited).toHaveBeenCalledWith('c')

    fireEvent.click(screen.getByRole('tab', { name: 'Pós-resposta' }))
    expect(screen.getByRole('button', { name: 'Abrir scripts de Pedidos' })).toBeInTheDocument()
  })
})
