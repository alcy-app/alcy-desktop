import { invoke } from '@tauri-apps/api/core'
import type { EnvironmentDto, EnvironmentVariableDto } from './list-environments'
import type { CollectionDto, CollectionsError } from './list-collections'

export type ImportWarningCode =
  | 'skippedProtocol'
  | 'unsupportedMethod'
  | 'invalidEntry'
  | 'unsupportedAuthentication'
  | 'savedTokenOnly'
  | 'unsupportedBody'
  | 'skippedFile'
  | 'missingProto'
  | 'unknownDynamicVariable'
  | 'templateTag'
  | 'skippedScriptEvent'
  | 'skippedExamples'

export interface ImportWarningDto {
  code: ImportWarningCode
  /** `blocked` when the item stayed out of the import. */
  severity: 'blocked' | 'attention'
  /** Names from the collection to the item, joined with ` / `. */
  path: string
  /** What the warning is about: a method, a file, a variable. May be empty. */
  detail: string
}

/** How the scripts of an import came out of the conversion. */
export interface ImportScriptSummaryDto {
  converted: number
  /** Kept as written, running through the compatibility layer. */
  compatible: number
  needsReview: number
  /** Scripts that send requests of their own; they are also in one of the counts above. */
  network: number
}

/** Variables to upsert, by name, into an environment the workspace already has (spec 0130). */
export interface EnvironmentMergeDto {
  environmentId: string
  variables: EnvironmentVariableDto[]
}

export interface ImportedCollectionDataDto {
  collections: CollectionDto[]
  environments: EnvironmentDto[]
  environmentMerges?: EnvironmentMergeDto[]
  scriptCount: number
  scriptSummary: ImportScriptSummaryDto
  /** All of them; `warnings` has only the first ones. */
  warningCount: number
  warnings: ImportWarningDto[]
}

export type ImportCollectionsResult =
  | { ok: true; value: ImportedCollectionDataDto }
  | { ok: false; error: CollectionsError }

/** `rootPath`: workspace que recebe a documentação importada (ADR 0035). */
export async function importCollections(path: string, rootPath: string): Promise<ImportCollectionsResult> {
  try {
    const value = await invoke<ImportedCollectionDataDto>('import_collections', { input: { path, rootPath } })
    return { ok: true, value }
  } catch (error) {
    return { ok: false, error: error as CollectionsError }
  }
}
