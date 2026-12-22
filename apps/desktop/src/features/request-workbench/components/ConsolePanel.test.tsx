import { useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useFloatingStack } from '../../../shared/panel-dock/use-floating-stack'
import { fireEvent, render, screen, within } from '../../../test-utils'
import { FLOATING_FRAMES, type ToolId } from '../tool-panels'
import type { ConsoleEntry } from '../use-console-state'
import { useToolPanels } from '../use-tool-panels'
import { ConsolePanel } from './ConsolePanel'

function entry(overrides: Partial<ConsoleEntry> = {}): ConsoleEntry {
  return {
    id: '1',
    kind: 'request',
    endpointUrl: 'https://api.test/users',
    executedAtMs: 0,
    durationMs: 10,
    outcome: 'error',
    statusCode: null,
    hasGraphqlErrors: false,
    errorKind: 'network',
    scriptMessage: null,
    detail: null,
    ...overrides,
  }
}

function recorder(overrides: Partial<React.ComponentProps<typeof ConsolePanel>['recorder']> = {}) {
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

const BOUNDS = { left: 0, top: 0, width: 1000, height: 700 }

interface PanelProps {
  tool?: ToolId
  entries?: ConsoleEntry[]
  controls?: ReturnType<typeof recorder>
}

/** The panel with its own state, as the workbench holds it, opened at `tool`. */
function Panel({ tool = 'console', entries = [], controls = recorder() }: PanelProps) {
  const panels = useToolPanels()
  const stack = useFloatingStack(FLOATING_FRAMES)
  const { show } = panels
  useEffect(() => show(tool), [show, tool])
  return (
    <ConsolePanel
      panels={panels}
      bounds={BOUNDS}
      stack={stack}
      entries={entries}
      onClear={vi.fn()}
      onRemove={vi.fn()}
      recorder={controls}
      findReplace={<input aria-label="Find" />}
    />
  )
}

const renderConsole = (entries: ConsoleEntry[]) => render(<Panel entries={entries} />)

describe('ConsolePanel', () => {
  it('mostra os eventos em ordem cronológica e cada log de script separadamente', () => {
    renderConsole([
      entry({ id: 'request', endpointUrl: 'https://api.test/first' }),
      entry({ id: 'a', kind: 'script', outcome: 'success', errorKind: null, scriptMessage: 'token obtido' }),
      entry({ id: 'b', kind: 'script', outcome: 'success', errorKind: null, scriptMessage: 'fim' }),
    ])

    const rows = screen.getAllByRole('button', { name: 'Ver detalhes da requisição' })
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent('first')
    expect(rows[1]).toHaveTextContent('token obtido')
    expect(rows[2]).toHaveTextContent('fim')
  })

  it('busca nas mensagens de script e filtra por nível', () => {
    renderConsole([
      entry({ id: 'ok', kind: 'script', outcome: 'success', errorKind: null, scriptMessage: 'token obtido' }),
      entry({ id: 'error', kind: 'script', outcome: 'error', errorKind: null, scriptMessage: 'falha crítica' }),
    ])

    const filter = within(screen.getByRole('tabpanel')).getByLabelText('Filtrar chamadas')
    fireEvent.change(filter, { target: { value: 'crítica' } })
    expect(screen.queryByText('token obtido')).not.toBeInTheDocument()
    expect(screen.getByText('falha crítica')).toBeInTheDocument()

    fireEvent.change(filter, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Erros' }))
    expect(screen.queryByText('token obtido')).not.toBeInTheDocument()
    expect(screen.getByText('falha crítica')).toBeInTheDocument()
  })

  it('pausa o acompanhamento ao rolar e sinaliza novos eventos', () => {
    const first = entry({ id: 'first', endpointUrl: 'https://api.test/first' })
    const view = renderConsole([first])
    const list = screen.getByRole('list', { name: 'Console de requisições' })
    Object.defineProperties(list, {
      scrollHeight: { configurable: true, value: 1_000 },
      clientHeight: { configurable: true, value: 200 },
      scrollTop: { configurable: true, value: 0, writable: true },
    })
    fireEvent.scroll(list)

    view.rerender(<Panel entries={[first, entry({ id: 'second', endpointUrl: 'https://api.test/second' })]} />)

    const goToEnd = screen.getByRole('button', { name: 'Ir para o fim · 1 novos' })
    fireEvent.click(goToEnd)
    expect(screen.queryByRole('button', { name: /Ir para o fim/ })).not.toBeInTheDocument()
  })

  it('copia o resumo de um evento do console', () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    renderConsole([entry({ outcome: 'success', errorKind: null, statusCode: 200 })])

    fireEvent.click(screen.getByRole('button', { name: 'Copiar evento' }))
    expect(writeText).toHaveBeenCalledWith('https://api.test/users · 200 · 10 ms')
  })

  it('expande um evento de script para ver a mensagem e a requisição de origem', () => {
    renderConsole([entry({ kind: 'script', outcome: 'success', errorKind: null, scriptMessage: 'olá' })])

    fireEvent.click(screen.getByRole('button', { name: 'Ver detalhes da requisição' }))

    expect(screen.getAllByText('olá')).toHaveLength(2)
    expect(screen.getByText('https://api.test/users')).toBeInTheDocument()
  })

  describe('request body', () => {
    const detail = (requestBody: string): NonNullable<ConsoleEntry['detail']> => ({
      method: 'post',
      requestBody,
      durationMs: 10,
      requestHeaders: [{ name: 'content-type', value: 'application/json' }],
      cookies: [],
      connection: { remoteAddress: null, httpVersion: 'HTTP/1.1', tlsCertificatePresent: false, certificateVerificationDisabled: false },
      finalUrl: null,
      waitingMs: 5,
      responseHeaders: [],
      body: { kind: 'inline', body: '{}' },
      bodyEncoding: 'text',
    })

    const requestBodySection = () =>
      screen.getByText('Request Body', { selector: 'summary' }).closest('details') as HTMLElement

    it('shows the body sent with the request, next to its headers', () => {
      renderConsole([entry({ outcome: 'success', errorKind: null, statusCode: 201, detail: detail('{"name":"Ana"}') })])
      fireEvent.click(screen.getByRole('button', { name: 'Ver detalhes da requisição' }))

      expect(requestBodySection()).toHaveTextContent('Ana')
    })

    it('says so when the request had no body', () => {
      renderConsole([entry({ outcome: 'success', errorKind: null, statusCode: 200, detail: detail('') })])
      fireEvent.click(screen.getByRole('button', { name: 'Ver detalhes da requisição' }))

      expect(within(requestBodySection()).getByText('Nenhum corpo enviado com a requisição.')).toBeInTheDocument()
    })
  })

  it('mostra a falha de script como evento de erro', () => {
    renderConsole([entry({ kind: 'script', outcome: 'error', errorKind: null, scriptMessage: 'boom' })])

    fireEvent.click(screen.getByRole('button', { name: 'Ver detalhes da requisição' }))

    expect(screen.getByText('Erro no script: boom')).toBeInTheDocument()
  })

  it('uma requisição comum não mostra o selo de script', () => {
    renderConsole([entry()])
    expect(screen.queryByText('Script')).not.toBeInTheDocument()
  })

  it('apresenta estado, métricas e inspetor próprios do gravador HAR', () => {
    const controls = recorder({
      entries: [
        entry({ id: 'ok', outcome: 'success', errorKind: null, statusCode: 200, durationMs: 20 }),
        entry({ id: 'failed', endpointUrl: 'https://api.test/failure', durationMs: null }),
      ],
    })
    render(<Panel tool="recording" controls={controls} />)

    expect(screen.getByText('Parado')).toBeInTheDocument()
    expect(screen.getByText('Capturas').nextElementSibling).toHaveTextContent('2')
    expect(screen.getByText('Falhas').nextElementSibling).toHaveTextContent('1')

    fireEvent.click(screen.getByRole('button', { name: /api.test\/failure/ }))
    const inspector = screen.getByLabelText('Inspetor da captura HAR')
    expect(within(inspector).getByText('https://api.test/failure')).toBeInTheDocument()
    expect(within(inspector).getByRole('tab', { name: 'Resumo' })).toHaveAttribute('aria-selected', 'true')
  })

  it('indica no gravador se os dados sensíveis estão ocultos ou visíveis', () => {
    const renderRecorder = (redactingSensitive: boolean) =>
      render(<Panel tool="recording" controls={recorder({ redactingSensitive })} />)

    const { unmount } = renderRecorder(true)
    expect(screen.getByText('Dados sensíveis ocultos')).toBeInTheDocument()
    unmount()

    renderRecorder(false)
    expect(screen.getByText('Dados sensíveis visíveis')).toBeInTheDocument()
  })
})

describe('ConsolePanel — tools side by side or on their own', () => {
  const PANEL = { left: 0, top: 380, width: 1000, height: 320 }
  const rectOf = ({ left, top, width, height }: typeof PANEL) => new DOMRect(left, top, width, height)

  // jsdom does no layout: the bottom panel, its sides evenly split and the windows at their style.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.matches('.rw-console-wrapper')) return rectOf(PANEL)
      if (this.matches('.console-panel-sides > .console-panel')) {
        if (!this.closest('[data-split]')) return rectOf(PANEL)
        return rectOf({ ...PANEL, width: 500, left: this.previousElementSibling ? 500 : 0 })
      }
      if (this.matches('section.floating-panel')) {
        const [left, top, width, height] = [this.style.left, this.style.top, this.style.width, this.style.height].map(parseFloat)
        return rectOf({ left, top, width, height })
      }
      return new DOMRect()
    })
    return () => vi.restoreAllMocks()
  })

  const tabNames = (tablist: string) => within(screen.getByRole('tablist', { name: tablist })).getAllByRole('tab').map((tab) => tab.textContent)
  const MAIN = 'Ferramentas de diagnóstico'
  const SIDE = 'Ferramentas de diagnóstico, lado direito'
  const preview = () => document.querySelector<HTMLElement>('.panel-dock-preview')
  const move = (x: number, y: number) => fireEvent.pointerMove(window, { clientX: x, clientY: y })
  const release = () => fireEvent.pointerUp(window)
  const pressTab = (name: string, x = 120) => fireEvent.pointerDown(screen.getByRole('tab', { name }), { button: 0, clientX: x, clientY: 390 })
  const consoleWindow = () => screen.getByRole('region', { name: 'Console' })

  it('floats a tool on its own when its tab is dragged out, keeping its content', () => {
    render(<Panel />)
    const filter = within(screen.getByRole('tabpanel', { name: 'Console' })).getByLabelText('Filtrar chamadas')
    fireEvent.change(filter, { target: { value: 'users' } })

    pressTab('Console')
    move(500, 100)
    expect(preview()).toHaveAttribute('data-place', 'floating')
    release()

    expect(consoleWindow()).toContainElement(filter)
    expect(filter).toHaveValue('users')
    expect(consoleWindow()).toHaveStyle({ top: '90px' })
    expect(tabNames(MAIN)).toEqual(['Gravador HAR', 'Localizar e substituir'])

    fireEvent.click(within(consoleWindow()).getByRole('button', { name: 'Encaixar Console' }))
    expect(screen.getByRole('tabpanel', { name: 'Console' })).toContainElement(filter)
    expect(filter).toHaveValue('users')
    expect(screen.getByRole('tab', { name: 'Console' })).toHaveFocus()
  })

  it('splits the panel when a tab is dropped on its right half and joins it back from the left', () => {
    render(<Panel />)
    pressTab('Console')
    move(800, 500)
    expect(preview()).toHaveTextContent('Direita')
    expect(preview()).toHaveStyle({ left: '500px', width: '500px' })
    release()

    expect(tabNames(MAIN)).toEqual(['Gravador HAR', 'Localizar e substituir'])
    expect(tabNames(SIDE)).toEqual(['Console'])
    expect(screen.getByRole('tabpanel', { name: 'Gravador HAR' })).toBeVisible()
    expect(screen.getByRole('tabpanel', { name: 'Console' })).toBeVisible()

    pressTab('Console', 520)
    move(200, 500)
    expect(preview()).toHaveTextContent('No painel inferior')
    release()
    expect(tabNames(MAIN)).toEqual(['Gravador HAR', 'Console', 'Localizar e substituir'])
    expect(screen.queryByRole('tablist', { name: SIDE })).not.toBeInTheDocument()
  })

  it('treats a press without movement as a click and cancels with Escape', () => {
    render(<Panel />)
    pressTab('Gravador HAR')
    release()
    fireEvent.click(screen.getByRole('tab', { name: 'Gravador HAR' }))
    expect(screen.getByRole('tab', { name: 'Gravador HAR' })).toHaveAttribute('aria-selected', 'true')

    pressTab('Console')
    move(500, 100)
    fireEvent.keyDown(window, { key: 'Escape' })
    release()
    expect(preview()).not.toBeInTheDocument()
    expect(tabNames(MAIN)).toHaveLength(3)
  })

  it('docks a floating tool on the side of the panel it is dropped at', () => {
    window.localStorage.setItem('alcy:panel:tool-places', '{"console":"floating"}')
    const view = render(<Panel />)
    view.rerender(<Panel tool="recording" />)
    const { left, top } = consoleWindow().style
    fireEvent.pointerDown(within(consoleWindow()).getByText('Console'), { button: 0, clientX: parseFloat(left) + 20, clientY: parseFloat(top) + 10 })
    move(500, 200)
    expect(preview()).not.toBeInTheDocument()
    move(900, 450)
    expect(preview()).toHaveAttribute('data-place', 'side')
    release()

    expect(tabNames(SIDE)).toEqual(['Console'])
    expect(screen.queryByRole('region', { name: 'Console' })).not.toBeInTheDocument()
  })

  it('brings the panel back when the last floating tool is dropped at the bottom', () => {
    window.localStorage.setItem('alcy:panel:tool-places', '{"recording":"floating","console":"floating","findReplace":"floating"}')
    render(<Panel />)
    expect(document.querySelector('.rw-console-wrapper')).not.toBeInTheDocument()
    fireEvent.pointerDown(within(consoleWindow()).getByText('Console'), { button: 0, clientX: 300, clientY: 330 })
    move(400, 695)
    expect(preview()).toHaveTextContent('No painel inferior')
    release()
    expect(tabNames(MAIN)).toEqual(['Console'])
  })

  it('moves tools without dragging and remembers where they were left', () => {
    const { unmount } = render(<Panel />)
    fireEvent.click(screen.getByRole('button', { name: 'Dividir painel' }))
    expect(tabNames(SIDE)).toEqual(['Console'])
    expect(screen.getByRole('tab', { name: 'Console' })).toHaveFocus()

    fireEvent.contextMenu(screen.getByRole('tab', { name: 'Localizar e substituir' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Destacar' }))
    expect(screen.getByRole('region', { name: 'Localizar e substituir' })).toHaveFocus()

    unmount()
    render(<Panel />)
    expect(tabNames(MAIN)).toEqual(['Gravador HAR'])
    expect(tabNames(SIDE)).toEqual(['Console'])
    fireEvent.click(screen.getByRole('button', { name: 'Juntar os lados' }))
    expect(tabNames(MAIN)).toEqual(['Gravador HAR', 'Console'])
  })

  it('resizes the sides with the pointer and the keyboard', () => {
    window.localStorage.setItem('alcy:panel:tool-places', '{"console":"side"}')
    render(<Panel />)
    document.querySelector('.console-panel-sides')!.getBoundingClientRect = () => rectOf(PANEL)
    const divider = screen.getByRole('separator', { name: 'Redimensionar os lados do painel inferior' })
    fireEvent.pointerDown(divider, { button: 0, clientX: 500 })
    move(300, 500)
    release()
    expect(divider).toHaveAttribute('aria-valuenow', '30')
    expect(window.localStorage.getItem('alcy:panel:tool-split')).toBe('0.3')
    fireEvent.keyDown(divider, { key: 'ArrowRight' })
    expect(divider).toHaveAttribute('aria-valuenow', '32')
    fireEvent.doubleClick(divider)
    expect(divider).toHaveAttribute('aria-valuenow', '50')
  })
})
