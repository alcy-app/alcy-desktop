import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '../../../test-utils'
import type { BatchScriptChange, BatchScriptTarget } from '../batch-scripts'
import { emptyRequestContent } from '../collection-tree'
import { BatchScriptModal } from './BatchScriptModal'

const target = (id: string, preRequestScript = '', locked = false): BatchScriptTarget => ({
  request: { id, name: id, protocol: 'rest', content: { ...emptyRequestContent('rest'), preRequestScript } },
  path: ['API', 'Orders'],
  collectionId: 'c1',
  locked,
})

function renderModal(targets: BatchScriptTarget[], initial: Partial<BatchScriptChange> = {}, onTrustScripts?: () => void, saved = true) {
  const onApply = vi.fn(async () => saved)
  const onClose = vi.fn()
  const change: BatchScriptChange = { phase: 'pre', script: 'const token = 1', mode: 'after', ...initial }
  render(
    <BatchScriptModal targets={targets} initialChange={change} onChange={() => {}} onTrustScripts={onTrustScripts} onApply={onApply} onClose={onClose} />,
  )
  return { onApply, onClose, change }
}

const submit = () => screen.getByRole('button', { name: /^Adicionar/ })

describe('BatchScriptModal', () => {
  it('adds the script to the checked requests and closes', async () => {
    const { onApply, onClose, change } = renderModal([target('r1'), target('r2'), target('r3')])

    fireEvent.click(screen.getByRole('checkbox', { name: 'r2' }))
    expect(screen.getByText('2 de 3')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: 'Pós-resposta' }))
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar a 2 requisições' }))

    expect(onApply).toHaveBeenCalledWith(['r1', 'r3'], { ...change, phase: 'post' })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('stays open when saving fails', async () => {
    const { onClose } = renderModal([target('r1')], {}, undefined, false)
    fireEvent.click(submit())
    await waitFor(() => expect(submit()).toBeEnabled())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('explains why there is nothing to add', () => {
    renderModal([target('r1', 'const token = 1')])
    expect(submit()).toBeDisabled()
    expect(screen.getByText('As requisições marcadas já têm este script.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Marcar todas as requisições' }))
    expect(screen.getByText('Marque ao menos uma requisição.')).toBeInTheDocument()
  })

  it('asks where to put the script only when a checked request has one', () => {
    renderModal([target('r1'), target('r2', 'old()')])
    const modes = () => screen.queryByRole('radiogroup', { name: 'Posição em relação ao script existente' })
    expect(modes()).toBeInTheDocument()

    fireEvent.click(within(modes()!).getByRole('radio', { name: 'Substituir' }))
    expect(screen.getByText('Será substituído')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: 'r2' }))
    expect(modes()).not.toBeInTheDocument()
  })

  it('warns about a variable both scripts declare', () => {
    renderModal([target('r1', 'const token = 0')])
    expect(screen.getByText('Já declara token')).toBeInTheDocument()
    expect(screen.getByText(/Os dois scripts juntos vão dar erro/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'Substituir' }))
    expect(screen.queryByText(/Os dois scripts juntos vão dar erro/)).not.toBeInTheDocument()
  })

  it('leaves out requests whose scripts are not trusted', () => {
    const onTrust = vi.fn()
    const { onApply } = renderModal([target('r1'), target('r2', '', true)], {}, onTrust)
    expect(screen.getByRole('checkbox', { name: 'r2' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Revisar confiança' }))
    expect(onTrust).toHaveBeenCalled()
    fireEvent.click(submit())
    expect(onApply).toHaveBeenCalledWith(['r1'], expect.anything())
  })

  it('starts with the focus in the script editor', () => {
    renderModal([target('r1')])
    expect(screen.getByRole('textbox', { name: 'Script de pré-requisição' })).toHaveFocus()
  })
})
