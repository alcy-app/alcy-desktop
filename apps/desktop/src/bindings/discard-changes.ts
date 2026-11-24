import { invokeResult, type CommandResult } from './invoke-result'
import type { VersionControlCommandError } from './version-control-types'

export interface DiscardChangesResultDto {
  localFileChanged: boolean
  /** Hash of the working copy left behind (`null` when the file was deleted). */
  localRevision: string | null
}

export type DiscardChangesResult = CommandResult<DiscardChangesResultDto, VersionControlCommandError>

/** Puts uncommitted changes of a file back as committed: the whole file when
 * `itemIds` is empty, otherwise only those entities. */
export function discardChanges(
  rootPath: string,
  operationId: string,
  fileName: string,
  itemIds: string[],
  expectedLocalRevision: string | null,
): Promise<DiscardChangesResult> {
  return invokeResult('discard_changes', { input: { rootPath, operationId, fileName, itemIds, expectedLocalRevision } })
}
