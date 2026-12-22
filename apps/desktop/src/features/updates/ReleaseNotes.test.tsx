import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '../../test-utils'
import { parseChangelog, releaseLines } from './release-notes'
import { ReleaseNotes } from './ReleaseNotes'

const LINES = releaseLines(
  parseChangelog(`## [2.0.0] - 2026-12-22

### Added

- **Paleta de comandos**: encontra \`tudo\`.
- **Servidor MCP local**: agentes no terminal.
- **Git**: ambientes nos commits.
- **Git**: descartar alterações.
- Copiar e colar.

### Fixed

${Array.from({ length: 9 }, (_, index) => `- Correção número ${index + 1}.`).join('\n')}

## [1.0.0] - 2026-10-01

### Added

- Primeira versão.
`),
  '2.0.0',
)

const renderNotes = (onTry = vi.fn()) => {
  const view = render(<ReleaseNotes lines={LINES} onTry={onTry} />)
  return { ...view, onTry }
}
const image = () => document.querySelector('.release-showcase-panel img')
const changes = () => within(screen.getByRole('region', { name: 'Todas as mudanças' }))

afterEach(() => vi.unstubAllGlobals())

describe('ReleaseNotes', () => {
  it('shows the version, its date and the highlights it has', () => {
    renderNotes()

    expect(screen.getByRole('heading', { level: 1, name: 'Novidades da versão 2.0.0' })).toBeInTheDocument()
    expect(screen.getByText('22 de dezembro de 2026')).toBeInTheDocument()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Paleta de comandos', 'Servidor MCP local'])
  })

  it('switches highlights with the arrows and takes the person to the feature', () => {
    const { onTry } = renderNotes()
    expect(screen.getByText('Shift')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Experimentar' }))
    expect(onTry).toHaveBeenLastCalledWith({ kind: 'action', action: 'openCommandPalette' })

    fireEvent.keyDown(screen.getByRole('tab', { name: 'Paleta de comandos' }), { key: 'ArrowDown' })
    const next = screen.getByRole('tab', { name: 'Servidor MCP local' })
    expect(next).toHaveFocus()
    expect(next).toHaveAttribute('aria-selected', 'true')
    expect(image()?.getAttribute('src')).toContain('mcp-server-pt-BR-light')
    fireEvent.click(screen.getByRole('button', { name: 'Experimentar' }))
    expect(onTry).toHaveBeenLastCalledWith({ kind: 'settings', page: 'agent' })
  })

  it('stops and plays an animation', () => {
    renderNotes()
    expect(image()?.getAttribute('src')).toContain('.animated.webp')
    fireEvent.click(screen.getByRole('button', { name: 'Parar animação' }))
    expect(image()?.getAttribute('src')).not.toContain('.animated.webp')
    fireEvent.click(screen.getByRole('button', { name: 'Reproduzir animação' }))
    expect(image()?.getAttribute('src')).toContain('.animated.webp')
  })

  it('starts still with reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    renderNotes()
    expect(image()?.getAttribute('src')).not.toContain('.animated.webp')
  })

  it('enlarges the image and walks through the highlights', async () => {
    renderNotes()
    fireEvent.click(screen.getByRole('button', { name: 'Ampliar imagem: Paleta de comandos' }))
    expect(screen.getByRole('dialog', { name: 'Paleta de comandos' })).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(screen.getByRole('dialog', { name: 'Servidor MCP local' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Próximo destaque' }))
    expect(screen.getByRole('dialog', { name: 'Paleta de comandos' })).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('joins entries of the same feature and renders inline Markdown', () => {
    renderNotes()
    const git = changes().getByRole('heading', { name: 'Git' }).closest('li')!
    expect(within(git).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Ambientes nos commits.', 'Descartar alterações.'])
    expect(changes().getByText('tudo').tagName).toBe('CODE')
  })

  it('goes from a change to its highlight', async () => {
    renderNotes()
    fireEvent.click(changes().getByRole('button', { name: 'Ver em ação: Servidor MCP local' }))
    const tab = screen.getByRole('tab', { name: 'Servidor MCP local' })
    expect(tab).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(tab).toHaveFocus())
  })

  it('collapses long lists', () => {
    renderNotes()
    expect(changes().queryByText('Correção número 9.')).not.toBeInTheDocument()
    fireEvent.click(changes().getByRole('button', { name: 'Mostrar mais 3' }))
    expect(changes().getByText('Correção número 9.')).toBeInTheDocument()
  })

  it('filters by kind and searches ignoring accents', () => {
    renderNotes()
    fireEvent.click(changes().getByRole('radio', { name: 'Correções 9' }))
    expect(changes().queryByRole('heading', { name: 'Git' })).not.toBeInTheDocument()
    expect(changes().getByText('Correção número 9.')).toBeInTheDocument()

    fireEvent.change(changes().getByRole('searchbox'), { target: { value: 'correcao numero 4' } })
    expect(changes().getAllByRole('listitem')).toHaveLength(1)
    expect(changes().getByRole('status')).toHaveTextContent('1 mudança(s) encontrada(s)')

    fireEvent.change(changes().getByRole('searchbox'), { target: { value: 'inexistente' } })
    expect(changes().getByText('Nenhuma mudança encontrada.')).toBeInTheDocument()
    fireEvent.click(changes().getByRole('button', { name: 'Limpar filtros' }))
    expect(changes().getByRole('heading', { name: 'Git' })).toBeInTheDocument()
  })

  it('opens an earlier version, which may have no highlights', () => {
    renderNotes()
    fireEvent.change(screen.getByRole('combobox', { name: 'Versão' }), { target: { value: '1.0' } })
    expect(screen.getByRole('heading', { level: 1, name: 'Novidades da versão 1.0.0' })).toBeInTheDocument()
    expect(screen.getByText('Primeira versão.')).toBeInTheDocument()
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
  })

  it('says in English that the list is in Portuguese', () => {
    window.localStorage.setItem('alcy:language', 'en')
    renderNotes()
    expect(screen.getByRole('tab', { name: 'Command palette' })).toBeInTheDocument()
    expect(image()?.getAttribute('src')).toContain('command-palette-en-light')
    expect(screen.getByText('This list is written in Portuguese only.')).toBeInTheDocument()
  })
})
