import type { AuthenticationInput, Cookie, ResponseHeader } from '../../bindings/execute-graphql-request'
import type { EnvironmentVariableDto } from '../../bindings/list-environments'
import { SENSITIVE_MASK } from '../environments/environments.types'
import { resolveTemplateRevealingSecrets } from './resolve-url'
import type { ConsoleEntry, ConsoleEntryDetail } from './use-console-state'

export interface SensitiveValue {
  name: string
  value: string
}

/** What redaction needs to know about the send, captured when the call was
 * recorded. */
export interface HarRedactionContext {
  /** Sensitive variables in effect for the send (including those the pre-request script changed). */
  sensitiveValues: SensitiveValue[]
  /** Headers that carry a credential beyond the known ones (e.g. the custom auth header). */
  secretHeaderNames: string[]
}

/** HAR recorder entry: the real data stays in memory only; the view and the
 * `.har` go through `redactRecordedEntry` while the security preference is
 * on. */
export interface RecordedEntry extends ConsoleEntry {
  redaction: HarRedactionContext
  /** Name of the `.har` the call was opened from; absent for calls recorded here. */
  importedFrom?: string
}

export type RecordedEntryInput = Omit<RecordedEntry, 'id'>

/** Builds the redaction context of a send: the active environment's
 * sensitive variables, plus the values the script wrote to them, and the
 * effective custom authentication header (own or inherited). */
export function harRedactionContext(
  variables: EnvironmentVariableDto[],
  environmentChanges: SensitiveValue[],
  authentication: AuthenticationInput | undefined,
): HarRedactionContext {
  const sensitive = variables.filter((variable) => variable.sensitive)
  const sensitiveNames = new Set(sensitive.map((variable) => variable.name))
  return {
    sensitiveValues: [
      ...sensitive.map(({ name, value }) => ({ name, value })),
      ...environmentChanges.filter((change) => sensitiveNames.has(change.name)),
    ],
    secretHeaderNames:
      authentication?.type === 'customHeader' ? [resolveTemplateRevealingSecrets(authentication.name, variables).trim()] : [],
  }
}

const AUTHORIZATION_HEADERS = new Set(['authorization', 'proxy-authorization'])
const SECRET_HEADER_PATTERN = /token|api[-_ ]?key|secret|password|session|credential/i

/** Sensitive values ready to be searched for in one pass. */
interface SensitiveValueMatcher {
  pattern: RegExp
  nameOf: Map<string, string>
}

function sensitiveValueMatcher(values: SensitiveValue[]): SensitiveValueMatcher | null {
  const nameOf = new Map<string, string>()
  for (const { name, value } of values) {
    if (value !== '' && !nameOf.has(value)) nameOf.set(value, name)
  }
  if (nameOf.size === 0) return null
  // Longest first, so a secret that contains another is replaced whole.
  const alternatives = [...nameOf.keys()]
    .sort((a, b) => b.length - a.length)
    .map((value) => value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'))
  return { pattern: new RegExp(alternatives.join('|'), 'g'), nameOf }
}

/** Replaces each sensitive value with `{{name}}`, the same convention as the
 * variable display. In one pass: replacing value by value would also match
 * inside the names just written, and with short values the text would grow at
 * every step until it no longer fits in memory. */
function replaceSensitiveValues(text: string, matcher: SensitiveValueMatcher | null): string {
  if (!matcher) return text
  return text.replace(matcher.pattern, (value) => `{{${matcher.nameOf.get(value)}}}`)
}

/** `Bearer abc` → `Bearer ••••••••`: the scheme helps to understand the call and is not secret. */
function maskAuthorization(value: string): string {
  const scheme = value.match(/^(\S+)\s+\S/)
  return scheme ? `${scheme[1]} ${SENSITIVE_MASK}` : SENSITIVE_MASK
}

/** `a=1; b=2` → `a=••••••••; b=••••••••`. */
function maskCookiePairs(value: string): string {
  return value
    .split(';')
    .map((pair) => {
      const separator = pair.indexOf('=')
      return separator < 0 ? pair : `${pair.slice(0, separator + 1)}${SENSITIVE_MASK}`
    })
    .join(';')
}

/** `sid=abc; Path=/; HttpOnly` → `sid=••••••••; Path=/; HttpOnly`: only the value is secret. */
function maskSetCookie(value: string): string {
  const attributes = value.indexOf(';')
  const pair = attributes < 0 ? value : value.slice(0, attributes)
  const rest = attributes < 0 ? '' : value.slice(attributes)
  return `${maskCookiePairs(pair)}${rest}`
}

function isSecretHeader(name: string, secretHeaderNames: Set<string>): boolean {
  return secretHeaderNames.has(name.toLowerCase()) || SECRET_HEADER_PATTERN.test(name)
}

/** Request header that carries a credential (authorization, cookie or a
 * secret-like name): the redaction rule, for callers that only decide. */
export function isCredentialHeader(name: string, secretHeaderNames: string[] = []): boolean {
  const lower = name.toLowerCase()
  return (
    AUTHORIZATION_HEADERS.has(lower) ||
    lower === 'cookie' ||
    isSecretHeader(name, new Set(secretHeaderNames.map((secret) => secret.toLowerCase())))
  )
}

function redactRequestHeader(header: ResponseHeader, secretHeaderNames: Set<string>, values: SensitiveValueMatcher | null): ResponseHeader {
  if (header.value === '') return header
  const name = header.name.toLowerCase()
  if (AUTHORIZATION_HEADERS.has(name)) return { ...header, value: maskAuthorization(header.value) }
  if (name === 'cookie') return { ...header, value: maskCookiePairs(header.value) }
  if (isSecretHeader(header.name, secretHeaderNames)) return { ...header, value: SENSITIVE_MASK }
  return { ...header, value: replaceSensitiveValues(header.value, values) }
}

function redactResponseHeader(header: ResponseHeader, secretHeaderNames: Set<string>): ResponseHeader {
  if (header.value === '') return header
  if (header.name.toLowerCase() === 'set-cookie') return { ...header, value: maskSetCookie(header.value) }
  if (isSecretHeader(header.name, secretHeaderNames)) return { ...header, value: SENSITIVE_MASK }
  return header
}

function redactCookie(cookie: Cookie): Cookie {
  return cookie.value === '' ? cookie : { ...cookie, value: SENSITIVE_MASK }
}

function redactDetail(detail: ConsoleEntryDetail, secretHeaderNames: Set<string>, values: SensitiveValueMatcher | null): ConsoleEntryDetail {
  return {
    ...detail,
    requestBody: replaceSensitiveValues(detail.requestBody, values),
    requestHeaders: detail.requestHeaders.map((header) => redactRequestHeader(header, secretHeaderNames, values)),
    finalUrl: detail.finalUrl === null ? null : replaceSensitiveValues(detail.finalUrl, values),
    cookies: detail.cookies.map(redactCookie),
    responseHeaders: detail.responseHeaders.map((header) => redactResponseHeader(header, secretHeaderNames)),
  }
}

function prepareRedaction(context: HarRedactionContext): { values: SensitiveValueMatcher | null; secretHeaderNames: Set<string> } {
  return {
    values: sensitiveValueMatcher(context.sensitiveValues),
    secretHeaderNames: new Set(context.secretHeaderNames.map((name) => name.toLowerCase())),
  }
}

/** Headers without credentials, under the HAR rules, for displays outside
 * the recorder such as the share image (`screenshot/`). */
export function redactHeaders(
  headers: ResponseHeader[],
  direction: 'request' | 'response',
  context: HarRedactionContext,
): ResponseHeader[] {
  const { values, secretHeaderNames } = prepareRedaction(context)
  return headers.map((header) =>
    direction === 'request'
      ? redactRequestHeader(header, secretHeaderNames, values)
      : redactResponseHeader(header, secretHeaderNames),
  )
}

/** Entries never change once recorded, so each one is redacted only once:
 * every new call would otherwise redact the whole recording again. */
const redactedEntries = new WeakMap<RecordedEntry, RecordedEntry>()

/** The recorded entry without credentials: authorization headers and
 * cookies masked, sensitive variable values replaced with `{{name}}` in the
 * URL, headers and request body. The response body is left unchanged. */
export function redactRecordedEntry(entry: RecordedEntry): RecordedEntry {
  const known = redactedEntries.get(entry)
  if (known) return known
  const { values, secretHeaderNames } = prepareRedaction(entry.redaction)
  const redacted = {
    ...entry,
    endpointUrl: replaceSensitiveValues(entry.endpointUrl, values),
    detail: entry.detail && redactDetail(entry.detail, secretHeaderNames, values),
  }
  redactedEntries.set(entry, redacted)
  return redacted
}
