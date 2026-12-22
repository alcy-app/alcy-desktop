import type { AuthenticationInput } from '../../../bindings/execute-graphql-request'
import type { ScopedVariableDto } from '../../../bindings/list-collections'
import type { EnvironmentVariableDto } from '../../../bindings/list-environments'
import type { WorkspaceScriptTrust } from '../../../bindings/script-trust'
import { findNode, nodeScriptsOf, variablesAboveNode, type NodeScripts, type TreeNode } from '../collection-tree'
import { collectionScriptsLock } from '../script-trust'
import { NodeSettingsModal, type NodeSettingsTab } from './NodeSettingsModal'

interface NodeSettingsProps {
  collections: TreeNode[]
  nodeId: string
  initialTab?: NodeSettingsTab
  environmentVariables: EnvironmentVariableDto[]
  workspaceScriptTrust: WorkspaceScriptTrust | null
  onRename: (id: string, name: string) => void
  onUpdateAuthentication: (id: string, authentication: AuthenticationInput) => void
  onUpdateVariables: (id: string, variables: ScopedVariableDto[]) => void
  onUpdateScripts: (id: string, scripts: NodeScripts) => void
  onTrustWorkspaceScripts: () => void
  onTrustCollectionScripts: (id: string) => void
  onClose: () => void
}

/** The settings of a collection or folder of the tree; nothing when it no longer exists. */
export function NodeSettings({
  collections,
  nodeId,
  initialTab,
  environmentVariables,
  workspaceScriptTrust,
  onRename,
  onUpdateAuthentication,
  onUpdateVariables,
  onUpdateScripts,
  onTrustWorkspaceScripts,
  onTrustCollectionScripts,
  onClose,
}: NodeSettingsProps) {
  const root = collections.find((collection) => findNode([collection], nodeId) !== null)
  const node = root ? findNode([root], nodeId) : null
  if (!root || !node) return null
  const lockReason = collectionScriptsLock(workspaceScriptTrust, root)
  return (
    <NodeSettingsModal
      kind={root.id === node.id ? 'collection' : 'folder'}
      nodeId={node.id}
      name={node.name}
      initialTab={initialTab}
      authentication={node.authentication}
      variables={node.variables}
      scripts={nodeScriptsOf(node)}
      scriptsLock={
        lockReason === null
          ? null
          : { reason: lockReason, onTrust: lockReason === 'workspace' ? onTrustWorkspaceScripts : () => onTrustCollectionScripts(root.id) }
      }
      environmentVariables={variablesAboveNode(environmentVariables, collections, node.id)}
      onSave={({ name, authentication, variables, scripts }) => {
        if (name !== node.name) onRename(node.id, name)
        onUpdateAuthentication(node.id, authentication)
        onUpdateVariables(node.id, variables)
        onUpdateScripts(node.id, scripts)
      }}
      onClose={onClose}
    />
  )
}
