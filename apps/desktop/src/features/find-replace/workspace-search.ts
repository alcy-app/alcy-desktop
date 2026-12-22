import type { EnvironmentState } from '../environments/environments.types'
import {
  buildEditorSearchReplacements,
  findEditorSearchMatches,
  type EditorSearchOptions,
  type EditorSearchRange,
} from '../request-workbench/editor-search'
import type {
  ExampleResponse,
  RequestContent,
  RequestExample,
  RequestSummary,
  TreeNode,
} from '../request-workbench/collection-tree'

/** Workspace-wide find and replace (spec 0167). Everything here runs over data the
 * frontend already holds; authentication and sensitive values are never searched. */

export type SearchScope = 'tabs' | 'collections' | 'environments'
export const SEARCH_SCOPES: readonly SearchScope[] = ['tabs', 'collections', 'environments']

export type FieldKind = 'name' | 'url' | 'headers' | 'params' | 'body' | 'scripts' | 'variables' | 'response'
export const FIELD_KINDS: readonly FieldKind[] = ['name', 'url', 'headers', 'params', 'body', 'scripts', 'variables', 'response']

export type FieldLabel =
  | 'name'
  | 'url'
  | 'headerName'
  | 'headerValue'
  | 'pathParam'
  | 'body'
  | 'formFieldName'
  | 'formFieldValue'
  | 'query'
  | 'graphqlVariables'
  | 'message'
  | 'preRequestScript'
  | 'postResponseScript'
  | 'variableName'
  | 'variableValue'
  | 'responseBody'
  | 'responseHeaderName'
  | 'responseHeaderValue'

/** A searchable text of a value. `path` stays valid while the value keeps its shape,
 * which a text replacement never changes. */
interface TextField<T> {
  path: string
  kind: FieldKind
  label: FieldLabel
  /** Header, form field or variable name the field belongs to. */
  detail?: string
  get(value: T): string
  set(value: T, text: string): T
}

function field<T>(
  path: string,
  kind: FieldKind,
  label: FieldLabel,
  get: (value: T) => string,
  set: (value: T, text: string) => T,
  detail?: string,
): TextField<T> {
  return { path, kind, label, get, set, ...(detail !== undefined ? { detail } : {}) }
}

/** Fields of an inner value seen from the value holding it. */
function lift<O, I>(fields: TextField<I>[], prefix: string, get: (outer: O) => I, set: (outer: O, inner: I) => O): TextField<O>[] {
  return fields.map((inner) => ({
    ...inner,
    path: `${prefix}.${inner.path}`,
    get: (outer: O) => inner.get(get(outer)),
    set: (outer: O, text: string) => set(outer, inner.set(get(outer), text)),
  }))
}

function replaceAt<T>(items: readonly T[], index: number, item: T): T[] {
  const next = [...items]
  next[index] = item
  return next
}

function headerFields<T extends { headers: { name: string; value: string; enabled: boolean }[] }>(
  value: T,
  kind: FieldKind,
  labels: { name: FieldLabel; value: FieldLabel },
): TextField<T>[] {
  return value.headers.flatMap((header, index) => [
    field<T>(`header.${index}.name`, kind, labels.name, (v) => v.headers[index]?.name ?? '', (v, text) => ({ ...v, headers: replaceAt(v.headers, index, { ...v.headers[index], name: text }) })),
    field<T>(`header.${index}.value`, kind, labels.value, (v) => v.headers[index]?.value ?? '', (v, text) => ({ ...v, headers: replaceAt(v.headers, index, { ...v.headers[index], value: text }) }), header.name),
  ])
}

function bodyFields(content: RequestContent): TextField<RequestContent>[] {
  switch (content.protocol) {
    case 'graphql':
      return [
        field('query', 'body', 'query', (c) => c.query, (c, text) => ({ ...c, query: text })),
        field('variables', 'body', 'graphqlVariables', (c) => c.variables, (c, text) => ({ ...c, variables: text })),
      ]
    case 'grpc':
      return [field('grpc.message', 'body', 'message', (c) => c.grpc.message, (c, text) => ({ ...c, grpc: { ...c.grpc, message: text } }))]
    case 'websocket':
      return content.websocket
        ? [field('websocket.message', 'body', 'message', (c) => c.websocket?.message ?? '', (c, text) => (c.websocket ? { ...c, websocket: { ...c.websocket, message: text } } : c))]
        : []
    case 'rest':
      break
  }
  const body = content.body
  if (body.type === 'raw') {
    return [field('body.raw', 'body', 'body', (c) => (c.body.type === 'raw' ? c.body.content : ''), (c, text) => (c.body.type === 'raw' ? { ...c, body: { ...c.body, content: text } } : c))]
  }
  if (body.type === 'urlencoded') {
    return body.fields.flatMap((entry, index) => [
      field<RequestContent>(`body.field.${index}.name`, 'body', 'formFieldName', (c) => (c.body.type === 'urlencoded' ? (c.body.fields[index]?.name ?? '') : ''), (c, text) =>
        c.body.type === 'urlencoded' ? { ...c, body: { ...c.body, fields: replaceAt(c.body.fields, index, { ...c.body.fields[index], name: text }) } } : c,
      ),
      field<RequestContent>(`body.field.${index}.value`, 'body', 'formFieldValue', (c) => (c.body.type === 'urlencoded' ? (c.body.fields[index]?.value ?? '') : ''), (c, text) =>
        c.body.type === 'urlencoded' ? { ...c, body: { ...c.body, fields: replaceAt(c.body.fields, index, { ...c.body.fields[index], value: text }) } } : c,
      entry.name),
    ])
  }
  if (body.type === 'formData') {
    return body.fields.flatMap((entry, index) => {
      const name = field<RequestContent>(`body.field.${index}.name`, 'body', 'formFieldName', (c) => (c.body.type === 'formData' ? (c.body.fields[index]?.name ?? '') : ''), (c, text) =>
        c.body.type === 'formData' ? { ...c, body: { ...c.body, fields: replaceAt(c.body.fields, index, { ...c.body.fields[index], name: text }) } } : c,
      )
      // File fields only cross as a path, which is never searched.
      if (entry.kind !== 'text') return [name]
      const value = field<RequestContent>(`body.field.${index}.value`, 'body', 'formFieldValue', (c) => {
        const current = c.body.type === 'formData' ? c.body.fields[index] : undefined
        return current?.kind === 'text' ? current.value : ''
      }, (c, text) => {
        if (c.body.type !== 'formData') return c
        const current = c.body.fields[index]
        return current?.kind === 'text' ? { ...c, body: { ...c.body, fields: replaceAt(c.body.fields, index, { ...current, value: text }) } } : c
      }, entry.name)
      return [name, value]
    })
  }
  return []
}

/** Searchable texts of request content; authentication is left out on purpose. */
function contentFields(content: RequestContent): TextField<RequestContent>[] {
  return [
    field('url', 'url', 'url', (c) => c.endpointUrl, (c, text) => ({ ...c, endpointUrl: text })),
    ...content.routeParams.map((param, index) =>
      field<RequestContent>(`routeParam.${index}.value`, 'params', 'pathParam', (c) => c.routeParams[index]?.value ?? '', (c, text) => ({
        ...c,
        routeParams: replaceAt(c.routeParams, index, { ...c.routeParams[index], value: text }),
      }), param.name),
    ),
    ...headerFields(content, 'headers', { name: 'headerName', value: 'headerValue' }),
    ...bodyFields(content),
    field('script.pre', 'scripts', 'preRequestScript', (c) => c.preRequestScript, (c, text) => ({ ...c, preRequestScript: text })),
    field('script.post', 'scripts', 'postResponseScript', (c) => c.postResponseScript, (c, text) => ({ ...c, postResponseScript: text })),
  ]
}

function responseFields(response: ExampleResponse): TextField<ExampleResponse>[] {
  return [
    field('body', 'response', 'responseBody', (r) => r.body, (r, text) => ({ ...r, body: text })),
    ...headerFields(response, 'response', { name: 'responseHeaderName', value: 'responseHeaderValue' }),
  ]
}

function nameField<T extends { name: string }>(): TextField<T> {
  return field<T>('name', 'name', 'name', (v) => v.name, (v, text) => ({ ...v, name: text }))
}

function scopedVariableFields<T extends { variables: { name: string; value: string }[] }>(value: T): TextField<T>[] {
  return value.variables.flatMap((variable, index) => [
    field<T>(`variable.${index}.name`, 'variables', 'variableName', (v) => v.variables[index]?.name ?? '', (v, text) => ({ ...v, variables: replaceAt(v.variables, index, { ...v.variables[index], name: text }) })),
    field<T>(`variable.${index}.value`, 'variables', 'variableValue', (v) => v.variables[index]?.value ?? '', (v, text) => ({ ...v, variables: replaceAt(v.variables, index, { ...v.variables[index], value: text }) }), variable.name),
  ])
}

function nodeFields(node: TreeNode): TextField<TreeNode>[] {
  return [
    nameField<TreeNode>(),
    ...scopedVariableFields(node),
    // Only existing scripts: an empty one has nothing to find.
    ...(node.preRequestScript
      ? [field<TreeNode>('script.pre', 'scripts', 'preRequestScript', (n) => n.preRequestScript ?? '', (n, text) => ({ ...n, preRequestScript: text }))]
      : []),
    ...(node.postResponseScript
      ? [field<TreeNode>('script.post', 'scripts', 'postResponseScript', (n) => n.postResponseScript ?? '', (n, text) => ({ ...n, postResponseScript: text }))]
      : []),
  ]
}

function requestFields(request: RequestSummary): TextField<RequestSummary>[] {
  return [
    nameField<RequestSummary>(),
    ...lift<RequestSummary, RequestContent>(contentFields(request.content), 'content', (r) => r.content, (r, content) => ({ ...r, content })),
  ]
}

function exampleFields(example: RequestExample): TextField<RequestExample>[] {
  return [
    nameField<RequestExample>(),
    ...lift<RequestExample, RequestContent>(contentFields(example.content), 'content', (e) => e.content, (e, content) => ({ ...e, content })),
    ...lift<RequestExample, ExampleResponse>(responseFields(example.response), 'response', (e) => e.response, (e, response) => ({ ...e, response })),
  ]
}

function environmentFields(environment: EnvironmentState): TextField<EnvironmentState>[] {
  return [
    nameField<EnvironmentState>(),
    ...environment.variables.flatMap((variable, index) => {
      const name = field<EnvironmentState>(`variable.${index}.name`, 'variables', 'variableName', (e) => e.variables[index]?.name ?? '', (e, text) => ({
        ...e,
        variables: replaceAt(e.variables, index, { ...e.variables[index], name: text }),
      }))
      // A sensitive value is never shown nor rewritten.
      if (variable.sensitive) return [name]
      const value = field<EnvironmentState>(`variable.${index}.value`, 'variables', 'variableValue', (e) => {
        const current = e.variables[index]
        return current && !current.sensitive ? current.value : ''
      }, (e, text) => {
        const current = e.variables[index]
        return current && !current.sensitive ? { ...e, variables: replaceAt(e.variables, index, { ...current, value: text }) } : e
      }, variable.name)
      return [name, value]
    }),
  ]
}

/** A request tab as the search sees it: its draft, plus the response when it edits an example. */
export interface SearchableTab {
  id: string
  name: string
  content: RequestContent
  exampleResponse?: ExampleResponse
}

function tabFields(tab: SearchableTab): TextField<SearchableTab>[] {
  return [
    ...lift<SearchableTab, RequestContent>(contentFields(tab.content), 'content', (t) => t.content, (t, content) => ({ ...t, content })),
    ...(tab.exampleResponse
      ? lift<SearchableTab, ExampleResponse>(responseFields(tab.exampleResponse), 'response', (t) => t.exampleResponse as ExampleResponse, (t, exampleResponse) => ({ ...t, exampleResponse }))
      : []),
  ]
}

export interface WorkspaceSearchSource {
  collections: TreeNode[]
  environments: EnvironmentState[]
  tabs: SearchableTab[]
}

/** What the search covers: everything, or the chosen collections, environments and open tabs. */
export type SearchTarget =
  | { kind: 'everything' }
  | { kind: 'chosen'; collectionIds: ReadonlySet<string>; environmentIds: ReadonlySet<string>; tabs: boolean }

export type EntityRef =
  | { scope: 'collections'; kind: 'collection' | 'folder'; id: string }
  | { scope: 'collections'; kind: 'request'; id: string; request: RequestSummary }
  | { scope: 'collections'; kind: 'example'; id: string; requestId: string; example: RequestExample; protocol: RequestSummary['protocol'] }
  | { scope: 'environments'; kind: 'environment'; id: string }
  | { scope: 'tabs'; kind: 'tab'; id: string; content: RequestContent; example: boolean }

export interface FieldResult {
  /** Unique across the search: entity key plus field path. */
  key: string
  path: string
  kind: FieldKind
  label: FieldLabel
  detail?: string
  text: string
  matches: EditorSearchRange[]
  /** More matches than the per-field cap. */
  limited: boolean
}

export interface EntityResult {
  key: string
  ref: EntityRef
  name: string
  /** Names of the folders and request above it, root collection first. */
  path: string[]
  /** Root collection for collection results; absent elsewhere. */
  group?: { id: string; name: string }
  fields: FieldResult[]
}

export type WorkspaceSearchResults = Record<SearchScope, EntityResult[]>

export type WorkspaceSearchOutcome =
  | { ok: true; results: WorkspaceSearchResults }
  | { ok: false; reason: 'emptyQuery' | 'invalidRegularExpression' }

export function entityKey(scope: SearchScope, id: string): string {
  return `${scope}:${id}`
}

export function fieldKey(entity: string, path: string): string {
  return `${entity}#${path}`
}

function searchFields<T>(entity: string, value: T, fields: TextField<T>[], query: string, options: EditorSearchOptions): FieldResult[] {
  const results: FieldResult[] = []
  for (const candidate of fields) {
    const text = candidate.get(value)
    if (!text) continue
    const { matches, limited } = findEditorSearchMatches(text, query, options)
    if (matches.length === 0) continue
    results.push({
      key: fieldKey(entity, candidate.path),
      path: candidate.path,
      kind: candidate.kind,
      label: candidate.label,
      ...(candidate.detail !== undefined ? { detail: candidate.detail } : {}),
      text,
      matches,
      limited,
    })
  }
  return results
}

function searchCollection(root: TreeNode, query: string, options: EditorSearchOptions): EntityResult[] {
  const group = { id: root.id, name: root.name }
  const results: EntityResult[] = []
  const visit = (node: TreeNode, path: string[], isRoot: boolean) => {
    const nodeKey = entityKey('collections', node.id)
    const nodeMatches = searchFields(nodeKey, node, nodeFields(node), query, options)
    if (nodeMatches.length > 0) {
      results.push({ key: nodeKey, ref: { scope: 'collections', kind: isRoot ? 'collection' : 'folder', id: node.id }, name: node.name, path, group, fields: nodeMatches })
    }
    const inside = [...path, node.name]
    for (const request of node.requests) {
      const requestKey = entityKey('collections', request.id)
      const requestMatches = searchFields(requestKey, request, requestFields(request), query, options)
      if (requestMatches.length > 0) {
        results.push({ key: requestKey, ref: { scope: 'collections', kind: 'request', id: request.id, request }, name: request.name, path: inside, group, fields: requestMatches })
      }
      for (const example of request.examples ?? []) {
        const exampleKey = entityKey('collections', example.id)
        const exampleMatches = searchFields(exampleKey, example, exampleFields(example), query, options)
        if (exampleMatches.length > 0) {
          results.push({
            key: exampleKey,
            ref: { scope: 'collections', kind: 'example', id: example.id, requestId: request.id, example, protocol: request.protocol },
            name: example.name,
            path: [...inside, request.name],
            group,
            fields: exampleMatches,
          })
        }
      }
    }
    for (const folder of node.folders) visit(folder, inside, false)
  }
  visit(root, [], true)
  return results
}

/** Why a query cannot run, or null when it can. */
export function queryProblem(query: string, options: EditorSearchOptions): 'emptyQuery' | 'invalidRegularExpression' | null {
  if (!query) return 'emptyQuery'
  return findEditorSearchMatches('', query, options).invalidRegularExpression ? 'invalidRegularExpression' : null
}

/** Finds the query in every covered field. Results are a snapshot: they do not follow later edits. */
export function searchWorkspace(
  source: WorkspaceSearchSource,
  query: string,
  options: EditorSearchOptions,
  target: SearchTarget,
): WorkspaceSearchOutcome {
  const problem = queryProblem(query, options)
  if (problem) return { ok: false, reason: problem }

  const includesCollection = (id: string) => target.kind === 'everything' || target.collectionIds.has(id)
  const includesEnvironment = (id: string) => target.kind === 'everything' || target.environmentIds.has(id)
  const includesTabs = target.kind === 'everything' || target.tabs

  const collections = source.collections.filter((root) => includesCollection(root.id)).flatMap((root) => searchCollection(root, query, options))

  const environments: EntityResult[] = []
  for (const environment of source.environments) {
    if (!includesEnvironment(environment.id)) continue
    const key = entityKey('environments', environment.id)
    const fields = searchFields(key, environment, environmentFields(environment), query, options)
    if (fields.length > 0) environments.push({ key, ref: { scope: 'environments', kind: 'environment', id: environment.id }, name: environment.name, path: [], fields })
  }

  const tabs: EntityResult[] = []
  if (includesTabs) {
    for (const tab of source.tabs) {
      const key = entityKey('tabs', tab.id)
      const fields = searchFields(key, tab, tabFields(tab), query, options)
      if (fields.length > 0) {
        tabs.push({ key, ref: { scope: 'tabs', kind: 'tab', id: tab.id, content: tab.content, example: tab.exampleResponse !== undefined }, name: tab.name, path: [], fields })
      }
    }
  }

  return { ok: true, results: { tabs, collections, environments } }
}

/** Every occurrence of the query in `text` replaced, with the editor's expansion rules. */
export function replaceInText(text: string, query: string, options: EditorSearchOptions, replacement: string): string {
  const changes = buildEditorSearchReplacements(text, query, options, { replacement, preserveCase: false })
  if (changes.length === 0) return text
  let result = ''
  let position = 0
  for (const change of changes) {
    result += text.slice(position, change.from) + change.insert
    position = change.to
  }
  return result + text.slice(position)
}

export interface Replacement {
  query: string
  options: EditorSearchOptions
  replacement: string
}

/** Selected field paths by entity key. */
export type FieldSelection = ReadonlyMap<string, ReadonlySet<string>>

/** Groups selected field keys by entity. */
export function selectionByEntity(fieldKeys: Iterable<string>): Map<string, Set<string>> {
  const byEntity = new Map<string, Set<string>>()
  for (const key of fieldKeys) {
    const separator = key.indexOf('#')
    if (separator < 0) continue
    const entity = key.slice(0, separator)
    const paths = byEntity.get(entity) ?? new Set<string>()
    paths.add(key.slice(separator + 1))
    byEntity.set(entity, paths)
  }
  return byEntity
}

function applyFields<T>(value: T, fields: TextField<T>[], paths: ReadonlySet<string> | undefined, change: Replacement): T {
  if (!paths || paths.size === 0) return value
  let next = value
  for (const candidate of fields) {
    if (!paths.has(candidate.path)) continue
    const before = candidate.get(next)
    const after = replaceInText(before, change.query, change.options, change.replacement)
    if (after !== before) next = candidate.set(next, after)
  }
  return next
}

export interface CollectionReplaceOutcome {
  collections: TreeNode[]
  /** Requests whose content changed, for open tabs that show them. */
  requests: RequestSummary[]
  examples: RequestExample[]
  changedFields: number
}

/** Applies the replacement to the selected fields of the current tree, keeping untouched nodes by reference. */
export function replaceInCollections(collections: TreeNode[], selection: FieldSelection, change: Replacement): CollectionReplaceOutcome {
  const requests: RequestSummary[] = []
  const examples: RequestExample[] = []
  let changedFields = 0
  const count = <T>(before: T, after: T, fields: TextField<T>[]) => {
    if (before === after) return
    changedFields += fields.filter((candidate) => candidate.get(before) !== candidate.get(after)).length
  }

  const visit = (node: TreeNode): TreeNode => {
    const ownFields = nodeFields(node)
    let next = applyFields(node, ownFields, selection.get(entityKey('collections', node.id)), change)
    count(node, next, ownFields)

    let requestsChanged = false
    const nextRequests = next.requests.map((request) => {
      const fields = requestFields(request)
      let updated = applyFields(request, fields, selection.get(entityKey('collections', request.id)), change)
      count(request, updated, fields)
      const contentChanged = updated.content !== request.content
      let examplesChanged = false
      const nextExamples = updated.examples?.map((example) => {
        const exampleFieldList = exampleFields(example)
        const updatedExample = applyFields(example, exampleFieldList, selection.get(entityKey('collections', example.id)), change)
        count(example, updatedExample, exampleFieldList)
        if (updatedExample !== example) {
          examplesChanged = true
          if (updatedExample.content !== example.content || updatedExample.response !== example.response) examples.push(updatedExample)
        }
        return updatedExample
      })
      if (examplesChanged && nextExamples) updated = { ...updated, examples: nextExamples }
      if (contentChanged) requests.push(updated)
      if (updated !== request) requestsChanged = true
      return updated
    })
    if (requestsChanged) next = { ...next, requests: nextRequests }

    let foldersChanged = false
    const nextFolders = next.folders.map((folder) => {
      const updated = visit(folder)
      if (updated !== folder) foldersChanged = true
      return updated
    })
    if (foldersChanged) next = { ...next, folders: nextFolders }
    return next
  }

  let changed = false
  const next = collections.map((root) => {
    const updated = visit(root)
    if (updated !== root) changed = true
    return updated
  })
  return { collections: changed ? next : collections, requests, examples, changedFields }
}

export function replaceInEnvironments(
  environments: EnvironmentState[],
  selection: FieldSelection,
  change: Replacement,
): { environments: EnvironmentState[]; changedFields: number } {
  let changedFields = 0
  let changed = false
  const next = environments.map((environment) => {
    const fields = environmentFields(environment)
    const updated = applyFields(environment, fields, selection.get(entityKey('environments', environment.id)), change)
    if (updated === environment) return environment
    changed = true
    changedFields += fields.filter((candidate) => candidate.get(environment) !== candidate.get(updated)).length
    return updated
  })
  return { environments: changed ? next : environments, changedFields }
}

export interface TabReplacement {
  tabId: string
  content: RequestContent
  exampleResponse?: ExampleResponse
}

export function replaceInTabs(tabs: SearchableTab[], selection: FieldSelection, change: Replacement): { tabs: TabReplacement[]; changedFields: number } {
  const changes: TabReplacement[] = []
  let changedFields = 0
  for (const tab of tabs) {
    const fields = tabFields(tab)
    const updated = applyFields(tab, fields, selection.get(entityKey('tabs', tab.id)), change)
    if (updated === tab) continue
    changedFields += fields.filter((candidate) => candidate.get(tab) !== candidate.get(updated)).length
    changes.push({ tabId: tab.id, content: updated.content, ...(updated.exampleResponse ? { exampleResponse: updated.exampleResponse } : {}) })
  }
  return { tabs: changes, changedFields }
}

/** Fields counted, and whether any of them hit the per-field cap. */
export function countMatches(entities: EntityResult[]): { matches: number; limited: boolean } {
  let matches = 0
  let limited = false
  for (const entity of entities) {
    for (const result of entity.fields) {
      matches += result.matches.length
      limited ||= result.limited
    }
  }
  return { matches, limited }
}

/** Keeps the fields of the given kinds, dropping entities left without any. */
export function filterByKind(entities: EntityResult[], kinds: ReadonlySet<FieldKind> | null): EntityResult[] {
  if (!kinds) return entities
  return entities.flatMap((entity) => {
    const fields = entity.fields.filter((result) => kinds.has(result.kind))
    if (fields.length === 0) return []
    return [fields.length === entity.fields.length ? entity : { ...entity, fields }]
  })
}
