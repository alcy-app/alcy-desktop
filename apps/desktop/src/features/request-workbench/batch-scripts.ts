import { javascriptLanguage } from '@codemirror/lang-javascript'
import type { WorkspaceScriptTrust } from '../../bindings/script-trust'
import type { RequestContent, RequestSummary, TreeNode } from './collection-tree'
import type { ScriptPhase } from './script-completions'
import { collectionScriptsLock } from './script-trust'

/** Where the script goes in a request that already has one in the same phase. */
export type BatchScriptMode = 'after' | 'before' | 'replace'

export interface BatchScriptChange {
  phase: ScriptPhase
  script: string
  mode: BatchScriptMode
}

/** What the change does to one request. */
export type BatchScriptOutcome = 'add' | 'merge' | 'replace' | 'unchanged'

/** A request reached by the selected collections, folders and requests. */
export interface BatchScriptTarget {
  request: RequestSummary
  /** Names from the collection to the folder that holds the request. */
  path: string[]
  collectionId: string
  /** Its scripts are not trusted, so nothing can be added to them (spec 0162). */
  locked: boolean
}

export function scriptField(phase: ScriptPhase): 'preRequestScript' | 'postResponseScript' {
  return phase === 'pre' ? 'preRequestScript' : 'postResponseScript'
}

/** Requests inside the selected items, once each and in tree order. */
export function batchScriptTargets(collections: TreeNode[], ids: Iterable<string>, workspace: WorkspaceScriptTrust | null): BatchScriptTarget[] {
  const selected = new Set(ids)
  return collections.flatMap((collection) => {
    const locked = collectionScriptsLock(workspace, collection) !== null
    const visit = (node: TreeNode, parentPath: string[], parentSelected: boolean): BatchScriptTarget[] => {
      const path = [...parentPath, node.name]
      const inside = parentSelected || selected.has(node.id)
      return [
        ...node.folders.flatMap((folder) => visit(folder, path, inside)),
        ...node.requests
          .filter((request) => inside || selected.has(request.id))
          .map((request) => ({ request, path, collectionId: collection.id, locked })),
      ]
    }
    return visit(collection, [], false)
  })
}

/** Line endings unified, without blank lines around the code. */
function normalized(script: string): string {
  return script.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd()
}

/** The script a request ends up with. A script it already has is not added twice. */
export function planBatchScript(existing: string, { script, mode }: Omit<BatchScriptChange, 'phase'>): { outcome: BatchScriptOutcome; next: string } {
  const added = normalized(script)
  const current = normalized(existing)
  if (added === '' || current === added) return { outcome: 'unchanged', next: existing }
  if (current === '') return { outcome: 'add', next: added }
  if (mode === 'replace') return { outcome: 'replace', next: added }
  if (`\n${current}\n`.includes(`\n${added}\n`)) return { outcome: 'unchanged', next: existing }
  return { outcome: 'merge', next: mode === 'before' ? `${added}\n\n${current}` : `${current}\n\n${added}` }
}

/** The content with its script changed, or `null` when it stays as it is. */
export function withBatchScript(content: RequestContent, change: BatchScriptChange): RequestContent | null {
  const field = scriptField(change.phase)
  const { outcome, next } = planBatchScript(content[field], change)
  return outcome === 'unchanged' ? null : { ...content, [field]: next }
}

/** Names a script declares at its top level; `true` when the name cannot be declared again (`const`, `let`, `class`). */
export function topLevelDeclarations(script: string): Map<string, boolean> {
  const names = new Map<string, boolean>()
  if (script.trim() === '') return names
  const root = javascriptLanguage.parser.parse(script).topNode
  for (let statement = root.firstChild; statement; statement = statement.nextSibling) {
    const lexical = statement.name === 'ClassDeclaration' || (statement.name === 'VariableDeclaration' && statement.getChild('var') === null)
    if (!lexical && statement.name !== 'VariableDeclaration' && statement.name !== 'FunctionDeclaration') continue
    const declare = (from: number, to: number) => {
      const name = script.slice(from, to)
      names.set(name, lexical || names.get(name) === true)
    }
    for (let child = statement.firstChild; child; child = child.nextSibling) {
      if (child.name === 'VariableDefinition') declare(child.from, child.to)
      else if (child.name === 'ObjectPattern' || child.name === 'ArrayPattern') {
        child.cursor().iterate((node) => {
          if (node.name === 'VariableDefinition') declare(node.from, node.to)
        })
      }
    }
  }
  return names
}

/** Names that make two scripts joined in one request a syntax error. */
export function conflictingNames(existing: ReadonlyMap<string, boolean>, added: ReadonlyMap<string, boolean>): string[] {
  return [...added].flatMap(([name, lexical]) => (existing.has(name) && (lexical || existing.get(name)) ? [name] : []))
}
