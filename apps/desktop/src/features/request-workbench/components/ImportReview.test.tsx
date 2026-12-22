import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '../../../test-utils'
import type { ImportScriptDto, PreparedImportDto } from '../../../bindings/prepared-import'
import { importSelection, type ImportFailure, type PreparedImportSelection } from '../import-review'
import { ImportReview } from './ImportReview'

const getPreparedImportScript = vi.fn()
vi.mock('../../../bindings/prepared-import', () => ({
  getPreparedImportScript: (...args: unknown[]) => getPreparedImportScript(...args),
}))

const script = (index: number, overrides: Partial<ImportScriptDto> = {}): ImportScriptDto => ({
  index,
  owner: 'request',
  phase: 'postResponse',
  path: `API / Request ${index}`,
  status: 'converted',
  usesNetwork: false,
  ...overrides,
})

function summary(id: string, overrides: Partial<PreparedImportDto> = {}): PreparedImportDto {
  return {
    id,
    format: 'postman',
    title: `API ${id}`,
    collectionCount: 1,
    folderCount: 2,
    requestCount: 7,
    environmentCount: 0,
    supportsDocumentation: false,
    scriptCount: 0,
    scriptSummary: { converted: 0, compatible: 0, needsReview: 0, network: 0 },
    scripts: [],
    outsideFileCount: 0,
    warningCount: 0,
    warnings: [],
    variables: [],
    environmentNames: [],
    collectionNames: [`API ${id}`],
    ...overrides,
  }
}

const withScripts = summary('a', {
  scriptCount: 2,
  scriptSummary: { converted: 1, compatible: 0, needsReview: 1, network: 1 },
  scripts: [
    script(0, { owner: 'collection', path: 'API', phase: 'preRequest', usesNetwork: true }),
    script(1, { status: 'needsReview' }),
  ],
})

function Harness({
  summaries,
  failures = [],
  scriptsCanBeTrusted = true,
  onImport = () => {},
}: {
  summaries: PreparedImportDto[]
  failures?: ImportFailure[]
  scriptsCanBeTrusted?: boolean
  onImport?: (items: PreparedImportSelection[]) => void
}) {
  const [items, setItems] = useState(() => summaries.map((value) => importSelection(`${value.id}.json`, value)))
  return (
    <ImportReview
      items={items}
      failures={failures}
      existingEnvironments={[]}
      scriptsCanBeTrusted={scriptsCanBeTrusted}
      onChange={(id, patch) => setItems((current) => current.map((item) => (item.summary.id === id ? { ...item, ...patch } : item)))}
      onRemove={(id) => setItems((current) => current.filter((item) => item.summary.id !== id))}
      onDismissFailure={() => {}}
      onBack={() => {}}
      onImport={() => onImport(items)}
    />
  )
}

beforeEach(() => {
  getPreparedImportScript.mockReset()
  getPreparedImportScript.mockResolvedValue({
    ok: true,
    value: { original: 'pm.test()', converted: 'al.test()', truncated: false, notes: [{ kind: 'unsupported', line: 3, api: 'pm.vault.get' }] },
  })
})

describe('ImportReview', () => {
  it('goes straight to the details of a single item', () => {
    render(<Harness summaries={[summary('a')]} />)

    expect(screen.queryByRole('list', { name: 'Itens da importação' })).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'API a' })).toHaveTextContent('Requisições7')
    expect(screen.getByText('Tudo neste arquivo pode ser importado.')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /Scripts/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Importar' })).toBeEnabled()
  })

  it('says how many variables the requests use without a value, until they are filled in', () => {
    const variable = (name: string, value: string) =>
      ({ key: `ref:${name}`, name, value, valueTruncated: false, sensitive: false, origin: { kind: 'referenced' as const }, included: true })
    render(<Harness summaries={[summary('a', { variables: [variable('host', ''), variable('token', '')] })]} />)
    expect(screen.getByText(/usam 2 variáveis que ainda não têm valor/)).toBeInTheDocument()
    const tab = screen.getByRole('tab', { name: /Variáveis/ })
    expect(tab.querySelector('.ui-tab-badge')).toHaveAttribute('data-tone', 'neutral')

    fireEvent.click(tab)
    fireEvent.change(screen.getAllByRole('textbox', { name: 'Valor' })[0], { target: { value: 'api.test' } })
    fireEvent.click(screen.getByRole('tab', { name: /Resumo/ }))
    expect(screen.getByText(/usam 1 variável que ainda não tem valor/)).toBeInTheDocument()
  })

  it('lists the items and the files that could not be read', () => {
    render(<Harness summaries={[summary('a'), summary('b')]} failures={[{ id: 'f', source: 'broken.json', message: 'formato inválido' }]} />)
    const list = screen.getByRole('list', { name: 'Itens da importação' })

    fireEvent.click(within(list).getByRole('button', { name: /API b/ }))
    expect(screen.getByRole('region', { name: 'API b' })).toBeInTheDocument()

    fireEvent.click(within(list).getByRole('button', { name: /broken\.json/ }))
    expect(screen.getByRole('alert')).toHaveTextContent('formato inválido')
    expect(screen.getByRole('button', { name: 'Importar 2 itens' })).toBeEnabled()
  })

  it('groups the warnings by what they mean, the ones left out first', () => {
    const warnings = [
      { code: 'templateTag' as const, severity: 'attention' as const, path: 'API / Tag', detail: 'response' },
      ...Array.from({ length: 7 }, (_, index) => ({ code: 'unsupportedMethod' as const, severity: 'blocked' as const, path: `API / Purge ${index}`, detail: 'PURGE' })),
    ]
    render(<Harness summaries={[summary('a', { warningCount: 8, warnings })]} />)

    const groups = screen.getByRole('tabpanel').querySelectorAll('.import-notes-group')
    expect(groups).toHaveLength(2)
    expect(groups[0]).toHaveTextContent('Não importado')
    expect(groups[0]).toHaveTextContent('O Alcy não tem este método HTTP.')
    expect(groups[1]).toHaveTextContent('API / Tag')
    expect(screen.queryByText('API / Purge 6')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar mais 2' }))
    expect(screen.getByText('API / Purge 6')).toBeInTheDocument()
  })

  it('compares the original and the converted script, starting at what needs review', async () => {
    render(<Harness summaries={[withScripts]} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Scripts' }))

    expect(await screen.findByRole('region', { name: 'Original' })).toHaveTextContent('pm.test()')
    expect(screen.getByRole('region', { name: 'No Alcy' })).toHaveTextContent('al.test()')
    expect(screen.getByText(/pm\.vault\.get não tem equivalente/)).toHaveTextContent('Linha 3')
    expect(getPreparedImportScript).toHaveBeenCalledTimes(1)
    expect(getPreparedImportScript).toHaveBeenCalledWith('a', 1)

    fireEvent.click(screen.getByRole('button', { name: /Collection · Pré-requisição.*Rede/ }))
    await vi.waitFor(() => expect(getPreparedImportScript).toHaveBeenLastCalledWith('a', 0))

    fireEvent.click(screen.getByRole('checkbox', { name: 'Só os que precisam de revisão' }))
    expect(within(screen.getByRole('list', { name: 'Scripts da importação' })).getAllByRole('button')).toHaveLength(1)
  })

  it('shows one pane for a script that did not change, and the reason when it cannot be read', async () => {
    getPreparedImportScript.mockResolvedValueOnce({ ok: true, value: { original: 'x()', converted: 'x()', truncated: false, notes: [] } })
    getPreparedImportScript.mockResolvedValueOnce({ ok: false, error: { kind: 'invalid', message: 'importação expirada' } })
    render(<Harness summaries={[withScripts]} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Scripts' }))

    expect(await screen.findByRole('region', { name: 'Sem mudanças' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Original' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Collection · Pré-requisição/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('importação expirada')
  })

  it('does not trust the scripts unless asked to', async () => {
    const onImport = vi.fn()
    render(<Harness summaries={[withScripts]} onImport={onImport} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Scripts' }))
    await screen.findByRole('region', { name: 'Original' })

    const trust = screen.getByRole('checkbox', { name: 'Confiar nos scripts desta importação' })
    expect(trust).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Importar' }))
    expect(onImport.mock.lastCall?.[0][0].trustScripts).toBe(false)

    fireEvent.click(trust)
    fireEvent.click(screen.getByRole('button', { name: 'Importar' }))
    expect(onImport.mock.lastCall?.[0][0].trustScripts).toBe(true)
  })

  it('offers no trust in a workspace that is not trusted', async () => {
    render(<Harness summaries={[withScripts]} scriptsCanBeTrusted={false} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Scripts' }))
    await screen.findByRole('region', { name: 'Original' })

    expect(screen.queryByRole('checkbox', { name: /Confiar/ })).not.toBeInTheDocument()
    expect(screen.getByText(/Este workspace não tem confiança/)).toBeInTheDocument()
  })

  it('blocks the import and names the item while a variable name is invalid', () => {
    const variables = [
      { key: 'v', name: 'host', value: 'x', valueTruncated: false, sensitive: false, origin: { kind: 'collection' as const, index: 0 }, included: true },
    ]
    render(<Harness summaries={[summary('a'), summary('b', { variables })]} />)
    fireEvent.click(within(screen.getByRole('list', { name: 'Itens da importação' })).getByRole('button', { name: /API b/ }))
    fireEvent.click(screen.getByRole('tab', { name: 'Variáveis' }))
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: '' } })

    expect(screen.getByRole('button', { name: 'Importar 2 itens' })).toBeDisabled()
    expect(screen.getByText('Revise as variáveis de API b.')).toBeInTheDocument()
  })
})
