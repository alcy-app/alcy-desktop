import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../../shared/i18n/LanguageProvider'
import { useEnvironmentsState } from './use-environments-state'

const listEnvironments = vi.fn()
const saveEnvironments = vi.fn()

vi.mock('../../bindings/list-environments', () => ({
  listEnvironments: (...args: unknown[]) => listEnvironments(...args),
}))

vi.mock('../../bindings/save-environments', () => ({
  saveEnvironments: (...args: unknown[]) => saveEnvironments(...args),
}))

function wrapper({ children }: { children: ReactNode }) {
  return <LanguageProvider>{children}</LanguageProvider>
}

describe('useEnvironmentsState', () => {
  it('keeps autosaving manual edits after an explicit save with unchanged values', async () => {
    const { result } = renderHook(() => useEnvironmentsState('/workspace'), { wrapper })
    await waitFor(() => expect(result.current.loaded).toBe(true))
    await act(async () => result.current.commitEnvironments((current) => current))
    expect(saveEnvironments).toHaveBeenCalledTimes(1)
    act(() => result.current.upsertVariable('dev', 'baseUrl', 'https://changed.test'))
    await waitFor(() => expect(saveEnvironments).toHaveBeenCalledTimes(2))
    expect(saveEnvironments.mock.lastCall?.[1].environments[0].variables).toContainEqual({ name: 'baseUrl', value: 'https://changed.test', sensitive: false })
  })

  beforeEach(() => {
    window.localStorage.clear()
    listEnvironments.mockReset().mockResolvedValue({
      ok: true,
      value: {
        environments: [{ id: 'dev', name: 'Dev', variables: [{ name: 'baseUrl', value: 'https://api.test', sensitive: false }] }],
        activeEnvironmentId: 'dev',
      },
    })
    saveEnvironments.mockReset().mockResolvedValue({ ok: true })
  })

  it('saves the environment without unnamed variable drafts', async () => {
    const { result } = renderHook(() => useEnvironmentsState('/workspace'), { wrapper })
    await waitFor(() => expect(result.current.activeEnvironment?.variables).toHaveLength(1))

    act(() => result.current.addVariable('dev'))
    // The blank row remains available in the table for editing.
    expect(result.current.activeEnvironment?.variables).toHaveLength(2)

    await waitFor(() => expect(saveEnvironments).toHaveBeenCalled())
    expect(saveEnvironments.mock.lastCall?.[1].environments[0].variables).toEqual([
      { name: 'baseUrl', value: 'https://api.test', sensitive: false },
    ])
  })

  it('duplicates an environment below the original with new ids and selects it', async () => {
    listEnvironments.mockResolvedValue({
      ok: true,
      value: {
        environments: [
          {
            id: 'dev',
            name: 'Dev',
            variables: [
              { name: 'baseUrl', value: 'https://api.test', sensitive: false },
              { name: 'token', value: 's3cr3t', sensitive: true },
            ],
          },
          { id: 'prod', name: 'Prod', variables: [] },
        ],
        activeEnvironmentId: 'prod',
      },
    })
    const { result } = renderHook(() => useEnvironmentsState('/workspace'), { wrapper })
    await waitFor(() => expect(result.current.environments).toHaveLength(2))

    act(() => result.current.duplicateEnvironment('dev'))

    const [original, copy, prod] = result.current.environments
    expect(prod.id).toBe('prod')
    expect(copy.id).not.toBe(original.id)
    expect(copy.name).toBe('Dev (cópia)')
    expect(copy.variables.map(({ name, value, sensitive }) => ({ name, value, sensitive }))).toEqual([
      { name: 'baseUrl', value: 'https://api.test', sensitive: false },
      { name: 'token', value: 's3cr3t', sensitive: true },
    ])
    expect(copy.variables.map((variable) => variable.id)).not.toEqual(original.variables.map((variable) => variable.id))
    expect(result.current.activeEnvironmentId).toBe(copy.id)

    // Editing the copy does not change the original.
    act(() => result.current.updateVariable(copy.id, copy.variables[0].id, { value: 'https://copy.test' }))
    expect(result.current.environments[0].variables[0].value).toBe('https://api.test')

    await waitFor(() => expect(saveEnvironments).toHaveBeenCalled())
    expect(saveEnvironments.mock.lastCall?.[1].environments.map((environment: { name: string }) => environment.name)).toEqual([
      'Dev',
      'Dev (cópia)',
      'Prod',
    ])
  })

  it('does not overwrite a file that could not be read', async () => {
    listEnvironments.mockResolvedValue({ ok: false, error: { kind: 'storage', message: 'arquivo corrompido' } })
    const { result } = renderHook(() => useEnvironmentsState('/workspace'), { wrapper })
    await waitFor(() => expect(result.current.loadError).toBe('arquivo corrompido'))

    act(() => {
      result.current.addEnvironment()
    })
    await new Promise((resolve) => setTimeout(resolve, 700))

    expect(saveEnvironments).not.toHaveBeenCalled()
  })

  it('merges imported variables into an existing environment by name and appends new environments', async () => {
    const { result } = renderHook(() => useEnvironmentsState('/workspace'), { wrapper })
    await waitFor(() => expect(result.current.activeEnvironment?.variables).toHaveLength(1))
    const existingRowId = result.current.environments[0].variables[0].id

    act(() =>
      result.current.importEnvironments(
        [{ id: 'imported-environment-1', name: 'Prod', variables: [{ name: 'host', value: 'p', sensitive: false }] }],
        [{ environmentId: 'dev', variables: [{ name: 'baseUrl', value: 'https://new.test', sensitive: false }, { name: 'token', value: 't', sensitive: true }] }],
      ),
    )

    const [dev, prod] = result.current.environments
    expect(dev.variables.map(({ name, value, sensitive }) => ({ name, value, sensitive }))).toEqual([
      { name: 'baseUrl', value: 'https://new.test', sensitive: false },
      { name: 'token', value: 't', sensitive: true },
    ])
    expect(dev.variables[0].id).toBe(existingRowId)
    expect(prod.name).toBe('Prod')
    expect(prod.id).not.toBe('imported-environment-1')
  })

  it('keeps active environment selection local to the machine without saving alcy-environments.json', async () => {
    listEnvironments.mockResolvedValue({
      ok: true,
      value: {
        environments: [
          { id: 'dev', name: 'Dev', variables: [{ name: 'baseUrl', value: 'https://dev.test', sensitive: false }] },
          { id: 'prod', name: 'Prod', variables: [{ name: 'baseUrl', value: 'https://prod.test', sensitive: false }] },
        ],
        activeEnvironmentId: 'dev',
      },
    })
    const onSaved = vi.fn()
    const { result } = renderHook(() => useEnvironmentsState('/workspace', onSaved), { wrapper })
    await waitFor(() => expect(result.current.activeEnvironmentId).toBe('dev'))

    act(() => result.current.setActiveEnvironmentId('prod'))
    expect(result.current.activeEnvironmentId).toBe('prod')
    await new Promise((resolve) => setTimeout(resolve, 650))

    expect(saveEnvironments).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()

    // Reloading after a pull preserves the person's local active environment selection.
    act(() => result.current.reload())
    await waitFor(() => expect(listEnvironments).toHaveBeenCalledTimes(2))
    expect(result.current.activeEnvironmentId).toBe('prod')

    // Editing a variable saves the environment data while preserving the file's original activeEnvironmentId on disk.
    act(() => result.current.upsertVariable('prod', 'baseUrl', 'https://prod-v2.test'))
    await waitFor(() => expect(saveEnvironments).toHaveBeenCalledTimes(1))
    expect(saveEnvironments.mock.lastCall?.[1].activeEnvironmentId).toBe('dev')
  })
})
