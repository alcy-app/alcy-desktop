import type { ScriptsSkipReason, WorkspaceScriptTrust } from '../../bindings/script-trust'
import type { RequestSummary, TreeNode } from './collection-tree'

/** Whether a request would run a script: whitespace-only scripts are skipped, as in the backend. */
export function requestHasScripts(request: RequestSummary): boolean {
  return request.content.preRequestScript.trim() !== '' || request.content.postResponseScript.trim() !== ''
}

/** Whether a collection or folder has scripts its requests inherit. */
function nodeHasOwnScripts(node: TreeNode): boolean {
  return (node.preRequestScript ?? '').trim() !== '' || (node.postResponseScript ?? '').trim() !== ''
}

/** Whether a collection or folder has a script, its own or of a request, at any depth. */
export function nodeHasScripts(node: TreeNode): boolean {
  return nodeHasOwnScripts(node) || node.requests.some(requestHasScripts) || node.folders.some(nodeHasScripts)
}

/** A collection, folder or request with scripts, for the review before trusting them. */
export interface ScriptedItem {
  id: string
  /** Names from the collection to the item, itself included. */
  path: string[]
  preRequestScript: string
  postResponseScript: string
}

/** Everything with a script in a collection, itself included. */
export function scriptedItems(node: TreeNode, parentPath: string[] = []): ScriptedItem[] {
  const path = [...parentPath, node.name]
  return [
    ...(nodeHasOwnScripts(node)
      ? [{ id: node.id, path, preRequestScript: node.preRequestScript ?? '', postResponseScript: node.postResponseScript ?? '' }]
      : []),
    ...node.requests.filter(requestHasScripts).map((request) => ({
      id: request.id,
      path: [...path, request.name],
      preRequestScript: request.content.preRequestScript,
      postResponseScript: request.content.postResponseScript,
    })),
    ...node.folders.flatMap((folder) => scriptedItems(folder, path)),
  ]
}

/** npm packages the scripts require with a literal `require('npm:…')`, without the prefix or
 * repetitions, in order of appearance: the ones trusting the scripts lets the app download from
 * esm.sh when they run (spec 0128). Mirrors `npm_requests` in `alcy-scripting`. */
export function npmPackages(scripts: string[]): string[] {
  const found: string[] = []
  for (const source of scripts) {
    for (let at = source.indexOf('require('); at !== -1; at = source.indexOf('require(', at + 1)) {
      const rest = source.slice(at + 'require('.length).trimStart()
      const quote = rest[0]
      if (quote !== "'" && quote !== '"' && quote !== '`') continue
      const end = rest.indexOf(quote, 1)
      if (end === -1) continue
      const literal = rest.slice(1, end)
      if (!literal.startsWith('npm:')) continue
      const name = literal.slice('npm:'.length).trim()
      if (name !== '' && !name.includes('$') && !found.includes(name)) found.push(name)
    }
  }
  return found
}

/** The collection (root node) holding the request, or `null` for an unsaved tab or an unknown id. */
export function collectionOfRequest(collections: TreeNode[], requestId: string | null): TreeNode | null {
  if (requestId === null) return null
  const holds = (node: TreeNode): boolean =>
    node.requests.some((request) => request.id === requestId) || node.folders.some(holds)
  return collections.find(holds) ?? null
}

/** Why the scripts of a collection do not run, mirroring the backend (spec 0162). A trust still
 * loading counts as not trusted, like the backend's undecided. */
export function collectionScriptsLock(
  workspace: WorkspaceScriptTrust | null,
  collection: TreeNode | null,
): ScriptsSkipReason | null {
  if (collection === null) return null
  if (workspace !== 'trusted') return 'workspace'
  return collection.untrustedScripts ? 'collection' : null
}
