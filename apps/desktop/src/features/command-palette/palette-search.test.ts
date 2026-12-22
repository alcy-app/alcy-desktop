import { describe, expect, it } from 'vitest'
import { buildSearchIndex, highlightParts, searchItems } from './palette-search'

const item = (label: string, keywords = '') => ({ label, keywords })
const search = (items: ReturnType<typeof item>[], query: string) =>
  searchItems(buildSearchIndex(items), query).map((match) => match.label)

describe('searchItems', () => {
  it('ranks exact, prefix, word start and inside matches, then keywords', () => {
    const items = [item('Listar', 'users'), item('superusers'), item('Get users'), item('Users list'), item('Users')]
    expect(search(items, 'users')).toEqual(['Users', 'Users list', 'Get users', 'superusers', 'Listar'])
  })

  it('ignores case and accents', () => {
    expect(search([item('Criar usuário')], 'USUARIO')).toEqual(['Criar usuário'])
    expect(search([item('Criar usuario')], 'usuário')).toEqual(['Criar usuario'])
  })

  it('needs every word, in the label or in the keywords', () => {
    const items = [item('Create order', 'Shop / Orders'), item('Create user', 'Accounts')]
    expect(search(items, 'order shop')).toEqual(['Create order'])
    expect(search(items, 'create')).toEqual(['Create user', 'Create order'])
    expect(search(items, 'order accounts')).toEqual([])
  })

  it('finds nothing for a blank query', () => {
    expect(search([item('Users')], '   ')).toEqual([])
  })
})

describe('highlightParts', () => {
  const matched = (label: string, query: string) => highlightParts(label, query).filter((part) => part.match).map((part) => part.text)

  it('marks the text as written, accents included', () => {
    expect(highlightParts('Criar usuário', 'usuario')).toEqual([{ text: 'Criar ', match: false }, { text: 'usuário', match: true }])
  })

  it('marks separate words and always keeps the whole label', () => {
    expect(matched('Create new order', 'order create')).toEqual(['Create', 'order'])
    for (const query of ['', 'x', 'new or', 'e']) {
      expect(highlightParts('Create new order', query).map((part) => part.text).join('')).toBe('Create new order')
    }
  })
})
