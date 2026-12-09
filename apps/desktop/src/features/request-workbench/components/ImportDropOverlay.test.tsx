import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileDropEvent } from '../../../bindings/on-file-drop'
import { openModals } from '../../../shared/ui/open-modals'
import { render, screen, waitFor } from '../../../test-utils'
import { ImportDropOverlay } from './ImportDropOverlay'

let dropHandler: ((event: FileDropEvent) => void) | undefined
const unlisten = vi.fn()

vi.mock('../../../bindings/on-file-drop', () => ({
  onFileDrop: (handler: (event: FileDropEvent) => void) => {
    dropHandler = handler
    return Promise.resolve(unlisten)
  },
}))

const emit = (event: FileDropEvent) => act(() => dropHandler?.(event))

async function renderOverlay(onImportFromPath = vi.fn().mockResolvedValue({ ok: true })) {
  const view = render(<ImportDropOverlay onImportFromPath={onImportFromPath} />)
  await waitFor(() => expect(dropHandler).toBeDefined())
  return { ...view, onImportFromPath }
}

describe('ImportDropOverlay', () => {
  beforeEach(() => {
    dropHandler = undefined
    unlisten.mockReset()
  })

  afterEach(() => {
    openModals.length = 0
  })

  it('avisa ao arrastar um PNG e importa ao soltar', async () => {
    let finish: (value: { ok: true }) => void = () => {}
    const onImportFromPath = vi.fn(() => new Promise<{ ok: true }>((resolve) => (finish = resolve)))
    await renderOverlay(onImportFromPath)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    emit({ type: 'enter', paths: ['/tmp/Listar usuários.PNG'] })
    expect(screen.getByRole('status')).toHaveTextContent('Solte para importar')

    emit({ type: 'drop', paths: ['/tmp/Listar usuários.PNG', '/tmp/notas.pdf'] })
    expect(screen.getByRole('status')).toHaveTextContent('Importando…')
    expect(onImportFromPath).toHaveBeenCalledWith('/tmp/Listar usuários.PNG')
    expect(onImportFromPath).toHaveBeenCalledTimes(1)

    await act(async () => finish({ ok: true }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('importa arquivos de coleção, arquivos de texto e pastas arrastados', async () => {
    const { onImportFromPath } = await renderOverlay()

    emit({ type: 'enter', paths: ['/tmp/requests.sh', '/tmp/colecao.json', '/tmp/pasta'] })
    expect(screen.getByRole('status')).toHaveTextContent('Solte para importar')

    emit({ type: 'drop', paths: ['/tmp/requests.sh', '/tmp/colecao.json', '/tmp/pasta'] })
    await waitFor(() => expect(onImportFromPath).toHaveBeenCalledTimes(3))
    expect(onImportFromPath).toHaveBeenNthCalledWith(1, '/tmp/requests.sh')
    expect(onImportFromPath).toHaveBeenNthCalledWith(2, '/tmp/colecao.json')
    expect(onImportFromPath).toHaveBeenNthCalledWith(3, '/tmp/pasta')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('ignora novos drops enquanto importa', async () => {
    let finish: (value: { ok: true }) => void = () => {}
    const onImportFromPath = vi.fn(() => new Promise<{ ok: true }>((resolve) => (finish = resolve)))
    await renderOverlay(onImportFromPath)

    emit({ type: 'drop', paths: ['/tmp/a.png'] })
    emit({ type: 'drop', paths: ['/tmp/a.png'] })
    expect(onImportFromPath).toHaveBeenCalledTimes(1)

    await act(async () => finish({ ok: true }))
    emit({ type: 'drop', paths: ['/tmp/b.png'] })
    expect(onImportFromPath).toHaveBeenCalledTimes(2)
  })

  it('bloqueia o app enquanto importa', async () => {
    let finish: (value: { ok: true }) => void = () => {}
    const onImportFromPath = vi.fn(() => new Promise<{ ok: true }>((resolve) => (finish = resolve)))
    await renderOverlay(onImportFromPath)
    const shortcut = vi.fn()
    document.addEventListener('keydown', shortcut)

    emit({ type: 'drop', paths: ['/tmp/colecao.json'] })
    const overlay = screen.getByRole('status')
    expect(overlay).toHaveClass('import-drop-overlay--busy')
    expect(overlay).toHaveAttribute('aria-busy', 'true')
    expect(openModals).toHaveLength(1)
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true }))
    expect(shortcut).not.toHaveBeenCalled()

    await act(async () => finish({ ok: true }))
    expect(openModals).toHaveLength(0)
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true }))
    expect(shortcut).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', shortcut)
  })

  it('some ao sair da janela e ignora arquivos sem formato importável', async () => {
    const { onImportFromPath } = await renderOverlay()

    emit({ type: 'enter', paths: ['/tmp/a.png'] })
    emit({ type: 'leave' })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    emit({ type: 'enter', paths: ['/tmp/foto.pdf'] })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    emit({ type: 'drop', paths: ['/tmp/foto.pdf'] })
    expect(onImportFromPath).not.toHaveBeenCalled()
  })

  it('não age com um modal aberto', async () => {
    const { onImportFromPath } = await renderOverlay()
    openModals.push(Symbol('modal'))

    emit({ type: 'enter', paths: ['/tmp/a.png'] })
    emit({ type: 'drop', paths: ['/tmp/a.png'] })

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(onImportFromPath).not.toHaveBeenCalled()
  })

  it('mostra o erro da importação', async () => {
    await renderOverlay(vi.fn().mockResolvedValue({ ok: false, message: 'o arquivo não tem dados de importação' }))

    emit({ type: 'drop', paths: ['/tmp/foto.png'] })

    expect(
      await screen.findByText('Não foi possível importar: o arquivo não tem dados de importação'),
    ).toBeInTheDocument()
  })

  it('para de escutar ao desmontar', async () => {
    const { unmount } = await renderOverlay()
    unmount()
    expect(unlisten).toHaveBeenCalled()
  })

  it('stands down over an element that takes its own drops', async () => {
    const target = document.createElement('div')
    target.setAttribute('data-file-drop-target', 'har-recorder')
    target.getBoundingClientRect = () => new DOMRect(0, 100, 800, 300)
    document.body.append(target)
    const { onImportFromPath } = await renderOverlay()

    emit({ type: 'enter', paths: ['/tmp/session.har'], position: { x: 10, y: 10 } })
    expect(screen.getByRole('status')).toBeInTheDocument()
    emit({ type: 'over', position: { x: 10, y: 150 } })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    emit({ type: 'drop', paths: ['/tmp/session.har'], position: { x: 10, y: 150 } })

    expect(onImportFromPath).not.toHaveBeenCalled()
    target.remove()
  })
})
