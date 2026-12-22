import type { ImportWarningCode, ImportWarningDto } from '../../bindings/import-collections'
import type { ImportScriptDto, ImportScriptNoteDto, PreparedImportDto } from '../../bindings/prepared-import'
import type { TranslationKey } from '../../shared/i18n/translations'
import { initialImportVariables, type ImportVariablesState } from './import-variables'

/** A file or text ready to import, with what the person chose for it. */
export interface PreparedImportSelection {
  source: string
  summary: PreparedImportDto
  includeDocumentation: boolean
  variables: ImportVariablesState
  /** Whether the imported collections are created trusting their scripts (spec 0162). */
  trustScripts: boolean
}

/** A source that could not be read; the rest of the batch goes on without it. */
export interface ImportFailure {
  id: string
  source: string
  message: string
}

export function importSelection(source: string, summary: PreparedImportDto): PreparedImportSelection {
  return {
    source,
    summary,
    includeDocumentation: summary.supportsDocumentation,
    variables: initialImportVariables(summary),
    trustScripts: false,
  }
}

const FORMAT_LABELS: Record<string, string> = {
  openapi: 'OpenAPI',
  postman: 'Postman',
  insomnia: 'Insomnia',
  bruno: 'Bruno',
  har: 'HAR',
  alcy: 'Alcy',
}

export function importFormatLabel(format: string): string {
  return FORMAT_LABELS[format] ?? format
}

/** What still needs the person's attention after the import: warnings and scripts to adjust. */
export function reviewPoints(summary: PreparedImportDto): number {
  return summary.warningCount + summary.scriptSummary.needsReview
}

export interface ImportWarningGroup {
  code: ImportWarningCode
  severity: ImportWarningDto['severity']
  entries: ImportWarningDto[]
}

/** Warnings of the same kind together, the ones about items left out first. */
export function groupImportWarnings(warnings: ImportWarningDto[]): ImportWarningGroup[] {
  const groups = new Map<ImportWarningCode, ImportWarningGroup>()
  for (const warning of warnings) {
    const group = groups.get(warning.code)
    if (group) group.entries.push(warning)
    else groups.set(warning.code, { code: warning.code, severity: warning.severity, entries: [warning] })
  }
  const all = [...groups.values()]
  return [...all.filter((group) => group.severity === 'blocked'), ...all.filter((group) => group.severity !== 'blocked')]
}

/** What happened and what it means, in plain words. */
export const WARNING_KEYS = {
  skippedProtocol: 'collections.importNote.skippedProtocol',
  unsupportedMethod: 'collections.importNote.unsupportedMethod',
  invalidEntry: 'collections.importNote.invalidEntry',
  unsupportedAuthentication: 'collections.importNote.unsupportedAuthentication',
  savedTokenOnly: 'collections.importNote.savedTokenOnly',
  unsupportedBody: 'collections.importNote.unsupportedBody',
  skippedFile: 'collections.importNote.skippedFile',
  missingProto: 'collections.importNote.missingProto',
  unknownDynamicVariable: 'collections.importNote.unknownDynamicVariable',
  templateTag: 'collections.importNote.templateTag',
  skippedScriptEvent: 'collections.importNote.skippedScriptEvent',
  skippedExamples: 'collections.importNote.skippedExamples',
} as const satisfies Record<ImportWarningCode, TranslationKey>

export const SCRIPT_NOTE_KEYS = {
  syntaxError: 'collections.importScriptNote.syntaxError',
  notAnalyzed: 'collections.importScriptNote.notAnalyzed',
  unsupported: 'collections.importScriptNote.unsupported',
  unknownModule: 'collections.importScriptNote.unknownModule',
  network: 'collections.importScriptNote.network',
  npmPackage: 'collections.importScriptNote.npmPackage',
  globals: 'collections.importScriptNote.globals',
} as const satisfies Record<ImportScriptNoteDto['kind'], TranslationKey>

export const SCRIPT_STATUS_KEYS = {
  converted: 'collections.importScriptStatus.converted',
  compatible: 'collections.importScriptStatus.compatible',
  needsReview: 'collections.importScriptStatus.needsReview',
} as const satisfies Record<ImportScriptDto['status'], TranslationKey>

export const SCRIPT_PHASE_KEYS = {
  preRequest: 'scripts.preRequest',
  postResponse: 'scripts.postResponse',
} as const satisfies Record<ImportScriptDto['phase'], TranslationKey>

export const SCRIPT_OWNER_KEYS = {
  collection: 'collections.importScriptOwner.collection',
  folder: 'collections.importScriptOwner.folder',
  request: 'collections.importScriptOwner.request',
} as const satisfies Record<ImportScriptDto['owner'], TranslationKey>
