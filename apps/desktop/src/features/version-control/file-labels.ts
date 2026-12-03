import type { ChangedItemDto } from '../../bindings/version-control-types'
import { FEATURE_FLAGS } from '../../shared/feature-flags'
import type { TranslationKey } from '../../shared/i18n/translations'

type Translate = (key: TranslationKey) => string

/** Friendly labels of the files tracked by version control, as translation keys. */
export const FILE_LABEL_KEYS: Record<string, TranslationKey> = {
  'alcy-workspace.json': 'vc.file.workspace',
  'alcy-collections.json': 'vc.file.collections',
  'alcy-flows.json': 'vc.file.flows',
  'alcy-api-docs.json': 'vc.file.apiDocs',
  'alcy-environments.json': 'vc.file.environments',
  // With the feature off, the file (if it changes) shows by its name only.
  ...(FEATURE_FLAGS.valueMonitors ? { 'alcy-value-monitors.json': 'vc.file.monitors' as const } : {}),
  'alcy-mock-servers.json': 'vc.file.mockServers',
}

/** Versioned folders: each of their files shows under the folder's label. */
const FOLDER_LABEL_KEYS: Record<string, TranslationKey> = {
  ...(FEATURE_FLAGS.documents ? { 'alcy-documents/': 'vc.file.documents' as const } : {}),
  'alcy-flow-assets/': 'vc.file.flowAssets',
}

/** Friendly label of a versioned file in the interface language; the name itself when there is none. */
export function fileLabel(name: string, t: Translate): string {
  const folder = Object.keys(FOLDER_LABEL_KEYS).find((prefix) => name.startsWith(prefix))
  const key = FILE_LABEL_KEYS[name] ?? (folder ? FOLDER_LABEL_KEYS[folder] : undefined)
  return key ? t(key) : name
}

/** Label key of a changed item's kind; a disabled feature's kind falls back to the generic one. */
export function itemKindLabelKey(kind: ChangedItemDto['itemKind']): TranslationKey {
  if (kind === 'monitor' && !FEATURE_FLAGS.valueMonitors) return 'vc.item.generic'
  return `vc.item.${kind}`
}

const PARTIAL_FORMAT_FILES = new Set([
  'alcy-collections.json',
  'alcy-flows.json',
  'alcy-environments.json',
  'alcy-value-monitors.json',
  'alcy-mock-servers.json',
])

/** Whether a versioned file has structured entities that can be viewed or staged individually (mirrors the backend list). */
export function supportsPartialFormat(name: string): boolean {
  return PARTIAL_FORMAT_FILES.has(name)
}
