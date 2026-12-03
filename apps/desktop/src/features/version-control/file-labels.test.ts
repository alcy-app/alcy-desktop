import { afterEach, describe, expect, it, vi } from 'vitest'

import { translate, type Language, type TranslationKey } from '../../shared/i18n/translations'

const flags = vi.hoisted(() => ({ updates: false, valueMonitors: true, documents: true }))
vi.mock('../../shared/feature-flags', () => ({ FEATURE_FLAGS: flags }))

const tr = (language: Language) => (key: TranslationKey) => translate(language, key)

async function loadLabels() {
  vi.resetModules()
  return import('./file-labels')
}

describe('rótulos do versionamento e a flag do monitor de valores', () => {
  afterEach(() => {
    flags.valueMonitors = true
  })

  it('ligada, nomeia o arquivo e o tipo de item', async () => {
    const { FILE_LABEL_KEYS, itemKindLabelKey } = await loadLabels()
    expect(FILE_LABEL_KEYS['alcy-value-monitors.json']).toBe('vc.file.monitors')
    expect(itemKindLabelKey('monitor')).toBe('vc.item.monitor')
  })

  it('desligada, o arquivo aparece só pelo nome e o item com rótulo genérico', async () => {
    flags.valueMonitors = false
    const { FILE_LABEL_KEYS, itemKindLabelKey } = await loadLabels()
    expect(FILE_LABEL_KEYS['alcy-value-monitors.json']).toBeUndefined()
    expect(itemKindLabelKey('monitor')).toBe('vc.item.generic')
    expect(itemKindLabelKey('flow')).toBe('vc.item.flow')
  })

  it('names files inside versioned folders by their folder', async () => {
    const { fileLabel } = await loadLabels()
    const t = tr('pt-BR')
    expect(fileLabel('alcy-mock-servers.json', t)).toBe('Mock servers')
    expect(fileLabel('alcy-documents/doc-1/document.json', t)).toBe('Documentos')
    expect(fileLabel('alcy-flow-assets/flow-1/users.csv', t)).toBe('Arquivos de flows')
    expect(fileLabel('alcy-history.json', t)).toBe('alcy-history.json')
  })

  it('follows the interface language instead of always showing Portuguese', async () => {
    const { fileLabel } = await loadLabels()
    const t = tr('en')
    expect(fileLabel('alcy-collections.json', t)).toBe('Collections')
    expect(fileLabel('alcy-environments.json', t)).toBe('Environments')
    expect(fileLabel('alcy-api-docs.json', t)).toBe('Documentation')
    expect(fileLabel('alcy-value-monitors.json', t)).toBe('Monitors')
    expect(fileLabel('alcy-documents/doc-1/document.json', t)).toBe('Documents')
    expect(fileLabel('alcy-flow-assets/flow-1/users.csv', t)).toBe('Flow files')
    expect(fileLabel('alcy-collections.json', tr('pt-BR'))).toBe('Coleções')
  })
})
