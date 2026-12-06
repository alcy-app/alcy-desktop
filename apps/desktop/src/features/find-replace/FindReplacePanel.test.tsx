import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '../../test-utils'
import { emptyRequestContent, type TreeNode } from '../request-workbench/collection-tree'
import { FindReplacePanel } from './FindReplacePanel'
import type { WorkspaceSearchSource } from './workspace-search'

function sourceWith(url: string): WorkspaceSearchSource {
  const collections: TreeNode[] = [
    {
      id: 'col-1',
      name: 'Ollama',
      folders: [],
      authentication: { type: 'inherit' },
      variables: [],
      requests: [{ id: 'req-1', name: 'Get Models', protocol: 'rest', content: { ...emptyRequestContent('rest'), endpointUrl: url } }],
    },
  ]
  return {
    collections,
    environments: [{ id: 'env-1', name: 'local', variables: [{ id: 'v1', name: 'base', value: url, sensitive: false }] }],
    tabs: [{ id: 'tab-1', name: 'Get Models', content: { ...emptyRequestContent('rest'), endpointUrl: url } }],
  }
}

function renderPanel(source: WorkspaceSearchSource, onReplace = vi.fn().mockResolvedValue(1), onOpen = vi.fn()) {
  const props = {
    readSource: () => source,
    revision: 0,
    collections: source.collections,
    environments: source.environments,
    onReplace,
    onOpen,
  }
  const view = render(<FindReplacePanel {...props} />)
  return { ...view, props, onReplace, onOpen }
}

function find(text: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Texto a localizar no workspace' }), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Localizar' }))
}

describe('FindReplacePanel', () => {
  it('waits for a search before listing results', () => {
    renderPanel(sourceWith('/api/tags'))
    expect(screen.getByText('Localize em todo o workspace')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Substituir' })).toBeDisabled()
  })

  it('lists results by scope and replaces the selected fields', async () => {
    const { onReplace } = renderPanel(sourceWith('/api/tags'))
    find('tags')

    expect(screen.getByRole('tab', { name: 'Abas abertas 1' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Collections 1' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Ambientes 1' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Collections 1' }))
    expect(screen.getByText('Ollama')).toBeInTheDocument()
    const card = screen.getByRole('article', { name: 'Get Models' })
    expect(within(card).getByText('tags', { selector: 'mark' })).toBeInTheDocument()

    fireEvent.click(within(card).getByRole('checkbox', { name: /^URL/ }))
    expect(screen.getByText('1 campo selecionado')).toBeInTheDocument()
    const replace = screen.getByRole('button', { name: 'Substituir' })
    expect(replace).toHaveAccessibleDescription('As alterações são salvas na hora.')
    fireEvent.change(screen.getByRole('textbox', { name: 'Texto de substituição' }), { target: { value: 'models' } })
    fireEvent.click(replace)

    expect(onReplace).toHaveBeenCalledWith(['collections:req-1#content.url'], {
      query: 'tags',
      options: { matchCase: false, wholeWord: false, regularExpression: false },
      replacement: 'models',
    })
    await screen.findByRole('button', { name: 'Substituir', busy: false })
  })

  it('selects every listed field and searches again after a replacement', () => {
    const { rerender, props } = renderPanel(sourceWith('/api/tags'))
    find('tags')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar todos' }))
    expect(screen.getByText('3 campos selecionados')).toBeInTheDocument()
    const replace = screen.getByRole('button', { name: 'Substituir' })
    expect(replace).toBeEnabled()
    expect(replace).toHaveAccessibleDescription('Alterações em abas abertas ficam nos rascunhos. Alterações em collections e ambientes são salvas na hora.')

    fireEvent.change(screen.getByRole('combobox', { name: 'Campos' }), { target: { value: 'url' } })
    expect(screen.getByText('2 campos selecionados')).toBeInTheDocument()

    const replaced = sourceWith('/api/models')
    rerender(<FindReplacePanel {...props} readSource={() => replaced} revision={1} />)
    expect(screen.getByRole('tab', { name: 'Abas abertas 0' })).toBeInTheDocument()
    expect(screen.getByText('Nenhum resultado para “tags”.')).toBeInTheDocument()
    expect(replace).toBeDisabled()
  })

  it('reports an invalid regular expression without searching', () => {
    renderPanel(sourceWith('/api/tags'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Expressão regular' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Texto a localizar no workspace' }), { target: { value: '(' } })
    expect(screen.getByText('Expressão regular inválida')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Localizar' })).toBeDisabled()
  })

  it('opens a request result from a custom search scope', () => {
    const { onOpen } = renderPanel(sourceWith('/api/tags'))
    expect(screen.queryByRole('checkbox', { name: 'Collections (1)' })).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Personalizado' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Collections (1)' }))
    find('tags')
    expect(screen.getByRole('tab', { name: 'Collections 1' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Abas abertas 0' })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('article', { name: 'Get Models' })).getByRole('button', { name: 'Abrir' }))
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: 'request', id: 'req-1' }))
  })
})
