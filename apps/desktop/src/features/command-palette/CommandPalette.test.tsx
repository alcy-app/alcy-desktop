import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '../../test-utils'
import { hasOpenModal } from '../../shared/ui/open-modals'
import type { TreeNode } from '../request-workbench/collection-tree'
import type { EnvironmentState } from '../environments/environments.types'
import type { FlowState } from '../flows/flows.types'
import { CommandPalette } from './CommandPalette'
import { paletteRecentsStorageKey } from './palette-recents'

const listMockServers = vi.fn()
vi.mock('../../bindings/mock-servers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../bindings/mock-servers')>()),
  listMockServers: (...args: unknown[]) => listMockServers(...args),
}))

const ROOT = '/workspace'

const request = (id: string, name: string, method = 'get', endpointUrl = 'https://api.test/items') =>
  ({ id, name, protocol: 'rest', content: { method, endpointUrl } }) as TreeNode['requests'][number]
const collection = (name: string, requests: TreeNode['requests'], folders: TreeNode[] = []): TreeNode =>
  ({ id: name, name, folders, requests, variables: [] }) as unknown as TreeNode

const collections = [
  collection('Loja', [request('r1', 'Criar pedido', 'post')], [collection('Contas', [request('r2', 'Listar usuários')])]),
]
const flows = [{ id: 'f1', name: 'Checkout', executionKind: 'functional' }] as unknown as FlowState[]
const environments = [{ id: 'e1', name: 'Produção', variables: [] }] as unknown as EnvironmentState[]

function open(props: Partial<Parameters<typeof CommandPalette>[0]> = {}) {
  const onRun = vi.fn()
  const onClose = vi.fn()
  const view = render(
    <CommandPalette
      rootPath={ROOT}
      actions={['saveRequest', 'openSettings']}
      modules={[{ id: 'history', label: 'Histórico', icon: null }]}
      collections={collections}
      flows={flows}
      flowFolders={[{ id: 'p1', name: 'Vendas', flowIds: ['f1'] }]}
      environments={environments}
      activeEnvironmentId="e1"
      onRun={onRun}
      onClose={onClose}
      {...props}
    />,
  )
  return { ...view, onRun, onClose }
}

const field = () => screen.getByRole('combobox')
const type = (value: string) => fireEvent.change(field(), { target: { value } })
const press = (name: string, init: object = {}) => fireEvent.keyDown(field(), { key: name, ...init })
const selected = () => screen.getByRole('option', { selected: true })

beforeEach(() => {
  listMockServers.mockReset()
  listMockServers.mockResolvedValue({ ok: true, value: { servers: [] } })
})

describe('CommandPalette', () => {
  it('starts with the available actions and destinations, leaving workspace items to the search', () => {
    open()
    const list = screen.getByRole('listbox')
    expect(field()).toHaveFocus()
    expect(within(list).getByRole('option', { name: /Salvar requisição/ })).toHaveTextContent('Ctrl+S')
    expect(within(list).getByRole('option', { name: /Histórico/ })).toBeInTheDocument()
    expect(within(list).queryByRole('option', { name: /Enviar requisição/ })).not.toBeInTheDocument()
    expect(within(list).queryByRole('option', { name: /Criar pedido/ })).not.toBeInTheDocument()
  })

  it('finds a request by name without accents and opens it with Enter', () => {
    const { onRun, onClose } = open()
    type('usuarios')
    expect(selected()).toHaveTextContent('Listar usuários')
    expect(selected()).toHaveTextContent('Loja / Contas')
    press('Enter')
    expect(onClose).toHaveBeenCalledOnce()
    expect(onRun).toHaveBeenCalledWith({ kind: 'request', requestId: 'r2' })
  })

  it.each([
    ['vendas', { kind: 'flow', flowId: 'f1' }],
    ['producao', { kind: 'environment', environmentId: 'e1' }],
    ['tema', { kind: 'settings', page: 'interface' }],
    ['historico barra', { kind: 'module', module: 'history' }],
  ])('"%s" leads to the right item', (query, target) => {
    const { onRun } = open()
    type(query)
    press('Enter')
    expect(onRun).toHaveBeenCalledWith(target)
  })

  it('lists mock servers once they load, and works without them', async () => {
    listMockServers.mockResolvedValue({ ok: true, value: { servers: [{ id: 'm1', name: 'Pagamentos', port: 3001, running: false, routesCount: 1 }] } })
    const { onRun } = open()
    type('3001')
    fireEvent.click(await screen.findByRole('option', { name: /Pagamentos/ }))
    expect(onRun).toHaveBeenCalledWith({ kind: 'mockServer', serverId: 'm1', name: 'Pagamentos' })
  })

  it('moves with the arrows, wrapping at the ends, and points the field at the option', () => {
    open()
    expect(selected()).toHaveTextContent('Salvar requisição')
    press('ArrowDown')
    expect(selected()).toHaveTextContent('Abrir configurações')
    expect(field()).toHaveAttribute('aria-activedescendant', selected().id)
    press('ArrowUp')
    press('ArrowUp')
    expect(selected()).toHaveAttribute('aria-posinset', selected().getAttribute('aria-setsize'))
  })

  it('goes back to the best match when the text changes', () => {
    open()
    press('ArrowDown')
    type('a')
    expect(selected()).toHaveAttribute('aria-posinset', '1')
  })

  it('says when nothing matches, and Enter does nothing', () => {
    const { onRun } = open()
    type('zzz')
    expect(screen.getByText('Nada encontrado para “zzz”.')).toBeInTheDocument()
    press('Enter')
    expect(onRun).not.toHaveBeenCalled()
  })

  it('shows what ran last first, skipping items that no longer exist', () => {
    window.localStorage.setItem(paletteRecentsStorageKey(ROOT), JSON.stringify(['request:gone', 'request:r1']))
    const first = open()
    expect(screen.getByText('Recentes')).toBeInTheDocument()
    expect(selected()).toHaveTextContent('Criar pedido')
    type('checkout')
    press('Enter')
    first.unmount()

    open()
    expect(selected()).toHaveTextContent('Checkout')
  })

  it.each([
    ['Escape', {}],
    ['P', { ctrlKey: true, shiftKey: true }],
  ])('closes with %s', (name, modifiers) => {
    const { onClose } = open()
    press(name, modifiers)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('ignores Enter while an input method is composing', () => {
    const { onRun } = open()
    press('Enter', { isComposing: true })
    expect(onRun).not.toHaveBeenCalled()
  })

  it('counts as a modal while open, keeps app shortcuts away and gives the focus back', () => {
    const before = document.createElement('button')
    document.body.append(before)
    before.focus()
    const { unmount } = open()
    expect(hasOpenModal()).toBe(true)
    // fireEvent returns false when the event was cancelled.
    expect(press('s', { ctrlKey: true })).toBe(false)
    expect(press('Tab')).toBe(false)
    expect(press('Delete')).toBe(true)
    unmount()
    expect(hasOpenModal()).toBe(false)
    expect(before).toHaveFocus()
    before.remove()
  })

  it('renders only part of a large result, and scrolls to the option in use', () => {
    const many = Array.from({ length: 3000 }, (_, at) => request(`n${at}`, `Pedido ${at}`))
    open({ collections: [collection('Grande', many)] })
    type('pedido')
    expect(selected()).toHaveAttribute('aria-setsize', '3000')
    expect(screen.getAllByRole('option').length).toBeLessThan(100)
    press('ArrowUp')
    expect(selected()).toHaveAttribute('aria-posinset', '3000')
  })
})
