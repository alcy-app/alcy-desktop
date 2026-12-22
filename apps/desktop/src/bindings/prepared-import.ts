import { invoke } from '@tauri-apps/api/core'
import type { ImportedCollectionDataDto, ImportScriptSummaryDto, ImportWarningDto } from './import-collections'
import { invokeResult, type CommandResult } from './invoke-result'
import type { CollectionsError } from './list-collections'

export interface PreparedImportDto {
  id: string
  format: 'openapi' | 'postman' | 'insomnia' | 'bruno' | 'har' | 'alcy' | string
  title: string
  collectionCount: number
  folderCount: number
  requestCount: number
  environmentCount: number
  supportsDocumentation: boolean
  scriptCount: number
  scriptSummary: ImportScriptSummaryDto
  /** The first scripts, without their code: `getPreparedImportScript` reads one at a time. */
  scripts: ImportScriptDto[]
  /** Body file fields pointing outside the workspace: blocked until the
   * file is picked again (spec 0163). */
  outsideFileCount: number
  warningCount: number
  /** The first warnings of `warningCount`. */
  warnings: ImportWarningDto[]
  /** Variables the review offers (spec 0130). */
  variables: ImportVariableCandidateDto[]
  /** Imported environment and collection names, by index. */
  environmentNames: string[]
  collectionNames: string[]
}

export interface ImportScriptDto {
  index: number
  owner: 'collection' | 'folder' | 'request'
  phase: 'preRequest' | 'postResponse'
  /** Names from the collection to the owner, joined with ` / `. */
  path: string
  status: 'converted' | 'compatible' | 'needsReview'
  usesNetwork: boolean
}

export interface ImportScriptNoteDto {
  kind: 'syntaxError' | 'notAnalyzed' | 'unsupported' | 'unknownModule' | 'network' | 'npmPackage' | 'globals'
  /** Line of the original script; `0` when the note is about the whole script. */
  line: number
  api: string
}

export interface ImportScriptCodeDto {
  original: string
  converted: string
  /** The review cuts very long scripts; the import keeps them whole. */
  truncated: boolean
  notes: ImportScriptNoteDto[]
}

export type ImportVariableOriginDto =
  | { kind: 'environment'; index: number }
  | { kind: 'collection'; index: number }
  | { kind: 'referenced' }

export interface ImportVariableCandidateDto {
  key: string
  name: string
  value: string
  /** Long values arrive cut and stay read-only; the commit keeps the original. */
  valueTruncated: boolean
  sensitive: boolean
  origin: ImportVariableOriginDto
  included: boolean
}

export type ImportVariableTargetDto =
  | { kind: 'importedEnvironment'; index: number }
  | { kind: 'newEnvironment'; name: string }
  | { kind: 'existingEnvironment'; id: string }
  | { kind: 'collection'; index: number }

export interface ImportVariableSelectionDto {
  key: string
  include: boolean
  name: string
  /** `null` keeps the imported value. */
  value: string | null
  sensitive: boolean
  target: ImportVariableTargetDto
}

export type PrepareImportResult =
  | { ok: true; value: PreparedImportDto }
  | { ok: false; error: CollectionsError }

export type CommitPreparedImportResult =
  | { ok: true; value: ImportedCollectionDataDto }
  | { ok: false; error: CollectionsError }

async function prepare(command: string, input: Record<string, string>): Promise<PrepareImportResult> {
  try {
    const value = await invoke<PreparedImportDto>(command, { input })
    return { ok: true, value }
  } catch (error) {
    return { ok: false, error: error as CollectionsError }
  }
}

export function prepareImportFromPath(path: string, rootPath: string): Promise<PrepareImportResult> {
  return prepare('prepare_import_from_path', { path, rootPath })
}

export function prepareImportFromUrl(url: string, rootPath: string): Promise<PrepareImportResult> {
  return prepare('prepare_import_from_url', { url, rootPath })
}

export function prepareImportFromText(content: string, rootPath: string): Promise<PrepareImportResult> {
  return prepare('prepare_import_from_text', { content, rootPath })
}

export async function commitPreparedImport(
  id: string,
  rootPath: string,
  includeDocumentation: boolean,
  variables?: ImportVariableSelectionDto[],
  trustScripts = false,
): Promise<CommitPreparedImportResult> {
  try {
    const value = await invoke<ImportedCollectionDataDto>('commit_prepared_import', {
      input: { id, rootPath, includeDocumentation, variables: variables ?? null, trustScripts },
    })
    return { ok: true, value }
  } catch (error) {
    return { ok: false, error: error as CollectionsError }
  }
}

/** Original and converted code of one script of a prepared import. */
export function getPreparedImportScript(id: string, index: number): Promise<CommandResult<ImportScriptCodeDto, CollectionsError>> {
  return invokeResult('get_prepared_import_script', { input: { id, index } })
}

export async function discardPreparedImport(id: string): Promise<void> {
  try {
    await invoke('discard_prepared_import', { input: { id } })
  } catch {
    // The session is temporary and also expires by the backend's limit.
  }
}
