import { describe, expect, it } from 'vitest'
import type { EnvironmentState } from '../environments/environments.types'
import { emptyRequestContent, type RequestContent, type RequestSummary, type TreeNode } from '../request-workbench/collection-tree'
import {
  countMatches,
  entityKey,
  fieldKey,
  filterByKind,
  queryProblem,
  replaceInCollections,
  replaceInEnvironments,
  replaceInTabs,
  replaceInText,
  searchWorkspace,
  selectionByEntity,
  type EntityResult,
  type SearchableTab,
  type WorkspaceSearchSource,
} from './workspace-search'

const plain = { matchCase: false, wholeWord: false, regularExpression: false }

function restContent(patch: Partial<RequestContent> = {}): RequestContent {
  return { ...emptyRequestContent('rest'), ...patch }
}

function request(id: string, name: string, patch: Partial<RequestContent> = {}): RequestSummary {
  return { id, name, protocol: 'rest', content: restContent(patch) }
}

function node(id: string, name: string, children: Partial<TreeNode> = {}): TreeNode {
  return { id, name, folders: [], requests: [], authentication: { type: 'inherit' }, variables: [], ...children }
}

const getModels = request('req-1', 'Get Models', {
  endpointUrl: '{{ollama_url}}/api/tags',
  headers: [{ name: 'X-Tags', value: 'tags=1', enabled: true }],
  authentication: { type: 'bearer', token: 'tags-secret' },
  postResponseScript: 'console.log("tags")',
})

const collections: TreeNode[] = [
  node('col-1', 'Ollama', {
    variables: [{ name: 'tags_path', value: '/api/tags' }],
    requests: [
      {
        ...getModels,
        examples: [
          {
            id: 'ex-1',
            name: 'Get Models',
            content: restContent({ endpointUrl: '{{ollama_url}}/api/tags' }),
            response: { statusCode: 200, headers: [], body: '{"tags": []}', language: 'json' },
          },
        ],
      },
    ],
    folders: [node('fold-1', 'Admin', { requests: [request('req-2', 'Pull', { endpointUrl: '/api/pull' })] })],
  }),
  node('col-2', 'Other', { requests: [request('req-3', 'tags list', { endpointUrl: '/tags' })] }),
]

const environments: EnvironmentState[] = [
  {
    id: 'env-1',
    name: 'local',
    variables: [
      { id: 'v1', name: 'tags_url', value: 'http://localhost/tags', sensitive: false },
      { id: 'v2', name: 'token', value: 'tags-token', sensitive: true },
    ],
  },
]

const tabs: SearchableTab[] = [{ id: 'tab-1', name: 'Get Models', content: restContent({ endpointUrl: '/api/tags', preRequestScript: 'tags()' }) }]

const source: WorkspaceSearchSource = { collections, environments, tabs }

function search(query: string, options = plain, target: Parameters<typeof searchWorkspace>[3] = { kind: 'everything' }) {
  const outcome = searchWorkspace(source, query, options, target)
  if (!outcome.ok) throw new Error(outcome.reason)
  return outcome.results
}

function fieldPaths(entity: EntityResult | undefined): string[] {
  return entity?.fields.map((result) => result.path) ?? []
}

describe('searchWorkspace', () => {
  it('finds the text in collections, examples, environments and open tabs', () => {
    const results = search('tags')

    const byKey = new Map(results.collections.map((entity) => [entity.key, entity]))
    expect(fieldPaths(byKey.get(entityKey('collections', 'col-1')))).toEqual(['variable.0.name', 'variable.0.value'])
    expect(fieldPaths(byKey.get(entityKey('collections', 'req-1')))).toEqual([
      'content.url',
      'content.header.0.name',
      'content.header.0.value',
      'content.script.post',
    ])
    expect(fieldPaths(byKey.get(entityKey('collections', 'ex-1')))).toEqual(['content.url', 'response.body'])
    expect(fieldPaths(byKey.get(entityKey('collections', 'req-3')))).toEqual(['name', 'content.url'])
    expect(byKey.has(entityKey('collections', 'req-2'))).toBe(false)

    expect(byKey.get(entityKey('collections', 'ex-1'))?.path).toEqual(['Ollama', 'Get Models'])
    expect(byKey.get(entityKey('collections', 'req-3'))?.group).toEqual({ id: 'col-2', name: 'Other' })

    expect(fieldPaths(results.environments[0])).toEqual(['variable.0.name', 'variable.0.value'])
    expect(fieldPaths(results.tabs[0])).toEqual(['content.url', 'content.script.pre'])
  })

  it('never searches authentication nor sensitive environment values', () => {
    const results = search('secret')
    expect(results.collections).toEqual([])
    const token = search('tags-token')
    expect(token.environments).toEqual([])
  })

  it('limits the search to the chosen collections, environments and tabs', () => {
    const results = search('tags', plain, { kind: 'chosen', collectionIds: new Set(['col-2']), environmentIds: new Set(), tabs: false })
    expect(results.collections.map((entity) => entity.key)).toEqual([entityKey('collections', 'req-3')])
    expect(results.environments).toEqual([])
    expect(results.tabs).toEqual([])
  })

  it('honours match case, whole word and regular expressions', () => {
    expect(search('TAGS', { ...plain, matchCase: true }).collections).toEqual([])
    const whole = search('tags', { ...plain, wholeWord: true })
    expect(fieldPaths(whole.environments[0])).toEqual(['variable.0.value'])
    const regex = search('api/(tags|pull)', { ...plain, regularExpression: true })
    expect(regex.collections.map((entity) => entity.key)).toContain(entityKey('collections', 'req-2'))
  })

  it('rejects an empty query and an invalid expression', () => {
    expect(searchWorkspace(source, '', plain, { kind: 'everything' })).toEqual({ ok: false, reason: 'emptyQuery' })
    expect(queryProblem('(', { ...plain, regularExpression: true })).toBe('invalidRegularExpression')
    expect(queryProblem('(', plain)).toBeNull()
  })

  it('counts matches and filters by field kind', () => {
    const results = search('tags')
    expect(countMatches(results.tabs)).toEqual({ matches: 2, limited: false })
    const scripts = filterByKind(results.collections, new Set(['scripts']))
    expect(scripts.map((entity) => entity.key)).toEqual([entityKey('collections', 'req-1')])
    expect(fieldPaths(scripts[0])).toEqual(['content.script.post'])
  })
})

describe('replace', () => {
  const change = { query: 'tags', options: plain, replacement: 'models' }

  it('expands capture groups only for regular expressions', () => {
    expect(replaceInText('/api/tags/tags', 'tags', plain, '$1')).toBe('/api/$1/$1')
    expect(replaceInText('/api/tags', 'api/(\\w+)', { ...plain, regularExpression: true }, 'v2/$1')).toBe('/v2/tags')
  })

  it('rewrites only the selected fields of the collection tree', () => {
    const selection = selectionByEntity([
      fieldKey(entityKey('collections', 'req-1'), 'content.url'),
      fieldKey(entityKey('collections', 'ex-1'), 'response.body'),
      fieldKey(entityKey('collections', 'col-1'), 'variable.0.value'),
      fieldKey(entityKey('collections', 'req-3'), 'name'),
    ])
    const outcome = replaceInCollections(collections, selection, change)
    const [ollama, other] = outcome.collections

    expect(ollama.variables).toEqual([{ name: 'tags_path', value: '/api/models' }])
    expect(ollama.requests[0].content.endpointUrl).toBe('{{ollama_url}}/api/models')
    expect(ollama.requests[0].content.headers[0].name).toBe('X-Tags')
    expect(ollama.requests[0].examples?.[0].response.body).toBe('{"models": []}')
    expect(ollama.requests[0].examples?.[0].content.endpointUrl).toBe('{{ollama_url}}/api/tags')
    expect(ollama.folders[0]).toBe(collections[0].folders[0])
    expect(other.requests[0].name).toBe('models list')
    expect(other.requests[0].content).toBe(collections[1].requests[0].content)

    expect(outcome.requests.map((item) => item.id)).toEqual(['req-1'])
    expect(outcome.examples.map((item) => item.id)).toEqual(['ex-1'])
    expect(outcome.changedFields).toBe(4)
  })

  it('keeps the tree untouched without a selection', () => {
    const outcome = replaceInCollections(collections, new Map(), change)
    expect(outcome.collections).toBe(collections)
    expect(outcome.changedFields).toBe(0)
  })

  it('rewrites environment fields but never a sensitive value', () => {
    const selection = selectionByEntity([
      fieldKey(entityKey('environments', 'env-1'), 'variable.0.value'),
      fieldKey(entityKey('environments', 'env-1'), 'variable.1.value'),
    ])
    const outcome = replaceInEnvironments(environments, selection, change)
    expect(outcome.environments[0].variables.map((variable) => variable.value)).toEqual(['http://localhost/models', 'tags-token'])
    expect(outcome.changedFields).toBe(1)
  })

  it('returns the new drafts of the open tabs', () => {
    const selection = selectionByEntity([fieldKey(entityKey('tabs', 'tab-1'), 'content.script.pre')])
    const outcome = replaceInTabs(tabs, selection, change)
    expect(outcome.tabs).toHaveLength(1)
    expect(outcome.tabs[0].content.preRequestScript).toBe('models()')
    expect(outcome.tabs[0].content.endpointUrl).toBe('/api/tags')
  })

  it('rewrites form, GraphQL and message bodies', () => {
    const form = request('req-form', 'Form', { body: { type: 'formData', fields: [{ kind: 'text', name: 'tags', enabled: true, value: 'tags' }, { kind: 'file', name: 'tags-file', enabled: true, filePath: '/tmp/tags' }] } })
    const graphql: RequestSummary = { id: 'req-gql', name: 'GQL', protocol: 'graphql', content: { ...emptyRequestContent('graphql'), query: '{ tags }', variables: '{"tags": 1}' } }
    const tree = [node('col-x', 'X', { requests: [form, graphql] })]
    const found = searchWorkspace({ collections: tree, environments: [], tabs: [] }, 'tags', plain, { kind: 'everything' })
    if (!found.ok) throw new Error(found.reason)
    const keys = found.results.collections.flatMap((entity) => entity.fields.map((result) => result.key))
    expect(keys).toEqual([
      fieldKey(entityKey('collections', 'req-form'), 'content.body.field.0.name'),
      fieldKey(entityKey('collections', 'req-form'), 'content.body.field.0.value'),
      fieldKey(entityKey('collections', 'req-form'), 'content.body.field.1.name'),
      fieldKey(entityKey('collections', 'req-gql'), 'content.query'),
      fieldKey(entityKey('collections', 'req-gql'), 'content.variables'),
    ])
    const outcome = replaceInCollections(tree, selectionByEntity(keys), change)
    const [updatedForm, updatedGraphql] = outcome.collections[0].requests
    expect(updatedForm.content.body).toEqual({ type: 'formData', fields: [{ kind: 'text', name: 'models', enabled: true, value: 'models' }, { kind: 'file', name: 'models-file', enabled: true, filePath: '/tmp/tags' }] })
    expect(updatedGraphql.content.query).toBe('{ models }')
    expect(updatedGraphql.content.variables).toBe('{"models": 1}')
  })
})
