import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../../test-utils'
import type { BatchScriptChange } from './batch-scripts'
import { emptyRequestContent, findRequest, type RequestContent, type TreeNode } from './collection-tree'
import type { WorkbenchTab } from './request-workbench.types'
import { useBatchScripts } from './use-batch-scripts'
import { useWorkbenchState } from './use-workbench-state'

const content = (preRequestScript = ''): RequestContent => ({ ...emptyRequestContent('rest'), preRequestScript })

const tree: TreeNode[] = [
  {
    id: 'c1',
    name: 'API',
    folders: [],
    requests: [
      { id: 'r1', name: 'One', protocol: 'rest', content: content() },
      { id: 'r2', name: 'Two', protocol: 'rest', content: content('old()') },
      { id: 'r3', name: 'Three', protocol: 'rest', content: content() },
    ],
    authentication: { type: 'inherit' },
    variables: [],
  },
]

const change: BatchScriptChange = { phase: 'pre', script: 'a()', mode: 'after' }

function Harness({ fail = false, replaceTabDraft = () => {}, dirty = false }: {
  fail?: boolean
  replaceTabDraft?: (tabId: string, content: RequestContent) => void
  dirty?: boolean
}) {
  const [collections, setCollections] = useState(tree)
  const workbench = useWorkbenchState([], '/workspace', collections)
  const tabs: WorkbenchTab[] = [{ ...workbench.activeTab, id: 't2', requestId: 'r2', preRequestScript: 'draft()', dirty }]
  const add = useBatchScripts({
    rootPath: '/workspace',
    commitCollections: async (update) => {
      if (fail) throw new Error('disk full')
      setCollections(update(collections))
    },
    tabs,
    replaceTabDraft,
  })
  const [result, setResult] = useState('')
  const scripts = ['r1', 'r2', 'r3'].map((id) => findRequest(collections, id)?.content.preRequestScript)
  return (
    <>
      <button onClick={() => void add(['r1', 'r2'], change).then((saved) => setResult(String(saved)))}>add</button>
      <button
        onClick={() =>
          setCollections((current) =>
            current.map((node) => ({ ...node, requests: node.requests.map((item) => (item.id === 'r1' ? { ...item, content: content('mine()') } : item)) })),
          )
        }
      >
        edit
      </button>
      <output data-testid="scripts">{JSON.stringify(scripts)}</output>
      <output data-testid="result">{result}</output>
    </>
  )
}

const scripts = () => JSON.parse(screen.getByTestId('scripts').textContent ?? '') as string[]

describe('useBatchScripts', () => {
  it('adds the script to the given requests and undoes it from the toast', async () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'add' }))

    expect(await screen.findByText('Script adicionado a 2 requisições.')).toBeInTheDocument()
    expect(scripts()).toEqual(['a()', 'old()\n\na()', ''])

    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))
    expect(await screen.findByText('Scripts restaurados.')).toBeInTheDocument()
    expect(scripts()).toEqual(['', 'old()', ''])
  })

  it('keeps a script edited after the change when undoing', async () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'add' }))
    await screen.findByText('Script adicionado a 2 requisições.')
    fireEvent.click(screen.getByRole('button', { name: 'edit' }))
    fireEvent.click(screen.getByRole('button', { name: 'Desfazer' }))

    expect(await screen.findByText(/exceto em 1 requisição/)).toBeInTheDocument()
    expect(scripts()).toEqual(['mine()', 'old()', ''])
  })

  it('adds the script to an unsaved draft, which would overwrite it on save', async () => {
    const replaceTabDraft = vi.fn()
    render(<Harness dirty replaceTabDraft={replaceTabDraft} />)
    fireEvent.click(screen.getByRole('button', { name: 'add' }))

    await waitFor(() => expect(replaceTabDraft).toHaveBeenCalledWith('t2', expect.objectContaining({ preRequestScript: 'draft()\n\na()' })))
  })

  it('reports a failed save and changes nothing', async () => {
    const replaceTabDraft = vi.fn()
    render(<Harness fail dirty replaceTabDraft={replaceTabDraft} />)
    fireEvent.click(screen.getByRole('button', { name: 'add' }))

    expect(await screen.findByText('Não foi possível salvar os scripts: disk full')).toBeInTheDocument()
    expect(screen.getByTestId('result')).toHaveTextContent('false')
    expect(scripts()).toEqual(['', 'old()', ''])
    expect(replaceTabDraft).not.toHaveBeenCalled()
  })
})
