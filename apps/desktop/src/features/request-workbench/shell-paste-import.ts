import { importCollectionsFromText } from '../../bindings/import-collections-from-text'
import type { RequestContent } from './collection-tree'
import { firstRequest } from './image-import'
import { requestFromDto } from './use-collections-state'

const COMMAND_IMPORT_MIN_MS = 350

/** Matches the native parser's supported executable names on the first useful
 * line, ignoring copied shell prompts, blank lines and leading comments. */
export function isShellCommand(text: string): boolean {
  const line = text
    .split(/\r?\n/)
    .map((value) => value.trim())
    .find((value) => value !== '' && !value.startsWith('#'))
  if (!line) return false
  const command = line.replace(/^\$\s+/, '')
  const executable = command.split(/\s+/, 1)[0] ?? ''
  if (executable.includes('://')) return false
  const name = executable.split(/[\\/]/).at(-1)?.toLowerCase().replace(/\.exe$/, '')
  return name === 'curl' || name === 'wget' || name === 'grpcurl'
}

export type ShellRequestResult = { ok: true; name: string; content: RequestContent } | { ok: false; message: string | null }

/** Converts a pasted command to the first imported request and keeps the loading
 * notice visible briefly. A null error message means no request was produced. */
export async function readShellRequest(text: string, rootPath: string): Promise<ShellRequestResult> {
  const [result] = await Promise.all([
    importCollectionsFromText(text, rootPath),
    new Promise((resolve) => setTimeout(resolve, COMMAND_IMPORT_MIN_MS)),
  ])
  if (!result.ok) return { ok: false, message: result.error.message }
  const dto = firstRequest(result.value.collections)
  return dto ? { ok: true, name: dto.name, content: requestFromDto(dto).content } : { ok: false, message: null }
}
