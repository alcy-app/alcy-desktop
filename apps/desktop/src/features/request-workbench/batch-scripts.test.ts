import { describe, expect, it } from 'vitest'
import { batchScriptTargets, conflictingNames, planBatchScript, topLevelDeclarations, withBatchScript } from './batch-scripts'
import { emptyRequestContent, type RequestSummary, type TreeNode } from './collection-tree'

const request = (id: string): RequestSummary => ({ id, name: id, protocol: 'rest', content: emptyRequestContent('rest') })
const node = (id: string, folders: TreeNode[], requests: RequestSummary[], extra: Partial<TreeNode> = {}): TreeNode => ({
  id,
  name: id,
  folders,
  requests,
  authentication: { type: 'inherit' },
  variables: [],
  ...extra,
})

const tree = [
  node('api', [node('orders', [node('old', [], [request('r3')])], [request('r2')])], [request('r1')]),
  node('imported', [], [request('r4')], { untrustedScripts: true }),
]
const ids = (selected: string[]) => batchScriptTargets(tree, selected, 'trusted').map((target) => target.request.id)

describe('batchScriptTargets', () => {
  it('reaches every depth of a collection or folder', () => {
    expect(ids(['api'])).toEqual(['r3', 'r2', 'r1'])
    expect(ids(['orders'])).toEqual(['r3', 'r2'])
  })

  it('lists a request once when its folder is selected too', () => {
    expect(ids(['orders', 'r2', 'r1'])).toEqual(['r3', 'r2', 'r1'])
  })

  it('locks requests whose scripts are not trusted', () => {
    const locked = (workspace: 'trusted' | 'untrusted') => batchScriptTargets(tree, ['r1', 'r4'], workspace).map((target) => target.locked)
    expect(locked('trusted')).toEqual([false, true])
    expect(locked('untrusted')).toEqual([true, true])
  })
})

describe('planBatchScript', () => {
  it('fills an empty script in any mode', () => {
    for (const mode of ['after', 'before', 'replace'] as const) {
      expect(planBatchScript(' \n', { script: '\n  a()\n\n', mode })).toEqual({ outcome: 'add', next: '  a()' })
    }
  })

  it('places the script around an existing one', () => {
    expect(planBatchScript('old()\n', { script: 'a()', mode: 'after' })).toEqual({ outcome: 'merge', next: 'old()\n\na()' })
    expect(planBatchScript('old()\n', { script: 'a()', mode: 'before' })).toEqual({ outcome: 'merge', next: 'a()\n\nold()' })
    expect(planBatchScript('old()\n', { script: 'a()', mode: 'replace' })).toEqual({ outcome: 'replace', next: 'a()' })
  })

  it('does not add the same script twice, whatever its line endings', () => {
    const script = 'a()\nb()'
    const { next } = planBatchScript('old()', { script, mode: 'after' })
    expect(planBatchScript(next.replaceAll('\n', '\r\n'), { script, mode: 'after' }).outcome).toBe('unchanged')
    expect(planBatchScript('aa()', { script: 'a()', mode: 'after' }).outcome).toBe('merge')
    expect(planBatchScript(next, { script, mode: 'replace' }).outcome).toBe('replace')
  })

  it('changes only the chosen phase', () => {
    const content = { ...emptyRequestContent('rest'), preRequestScript: 'pre()' }
    expect(withBatchScript(content, { phase: 'post', script: 'a()', mode: 'after' })).toEqual({ ...content, postResponseScript: 'a()' })
    expect(withBatchScript(content, { phase: 'pre', script: 'pre()', mode: 'after' })).toBeNull()
  })
})

describe('conflicting declarations', () => {
  const conflicts = (existing: string, added: string) => conflictingNames(topLevelDeclarations(existing), topLevelDeclarations(added))

  it('finds names a script joined to another would declare again', () => {
    expect(conflicts('const token = 1', 'let token = 2')).toEqual(['token'])
    expect(conflicts('var token = 1', 'const token = 2')).toEqual(['token'])
    expect(conflicts('const { id, user: { name } } = al.response.json()', 'const [id] = []; class name {}')).toEqual(['id', 'name'])
  })

  it('accepts redeclarations the language allows and names in inner scopes', () => {
    expect(conflicts('var a = 1; function b() {}', 'var a = 2; function b() {}')).toEqual([])
    expect(conflicts('const token = 1', "al.test('x', () => { const token = 2 })")).toEqual([])
  })
})
