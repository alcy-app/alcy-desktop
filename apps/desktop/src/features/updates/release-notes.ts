import changelog from '../../../../../CHANGELOG.md?raw'
import { APP_VERSION } from '../../shared/app-version'
import { translate } from '../../shared/i18n/translations'
import type { AppNotification } from '../notifications/notifications.types'
import { localized } from './update-notification'

/** Kinds of change, in the order they are shown. */
export const CHANGE_KINDS = ['added', 'changed', 'deprecated', 'removed', 'fixed', 'security'] as const
export type ChangeKind = (typeof CHANGE_KINDS)[number]

export interface ReleaseEntry {
  /** Bold name that opens the entry of a large feature. */
  title: string | null
  /** The rest of the entry, as inline Markdown and a sentence of its own. */
  text: string
}

export interface ReleaseSection {
  kind: ChangeKind
  entries: ReleaseEntry[]
}

export interface Release {
  /** `null` for the section still in progress, which the app never shows. */
  version: string | null
  /** `YYYY-MM-DD`; `null` when the version heading has no date. */
  date: string | null
  sections: ReleaseSection[]
}

/** What one page of release notes shows: a version and the earlier patches of its minor, newest first. */
export interface ReleaseLine {
  id: string
  version: string
  date: string | null
  releases: Release[]
}

const VERSION_HEADING = /^## \[?([^\]\s]+)\]?(?:\s*-\s*(\S+))?\s*$/
const KIND_HEADING = /^### (.+?)\s*$/
const ENTRY = /^[-*] (.*)$/
const CONTINUATION = /^\s+\S/
const ENTRY_TITLE = /^\*\*([^*]+)\*\*:\s*(.*)$/
const STABLE_VERSION = /^(\d+)\.(\d+)\.(\d+)$/
const UNRELEASED = 'Unreleased'

/** Accepts both date spellings of the changelog: `2026-09-25` and `30/09/2026`. */
function isoDate(raw: string | undefined): string | null {
  if (!raw) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw)
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null
}

/** An unknown heading must not hide its entries. */
function changeKind(heading: string): ChangeKind {
  return CHANGE_KINDS.find((kind) => kind === heading.toLowerCase()) ?? 'changed'
}

function parseEntry(text: string): ReleaseEntry {
  const named = ENTRY_TITLE.exec(text)
  // After "**Name**:" the text goes on in lowercase, which reads wrong once the name is a heading.
  return named ? { title: named[1], text: named[2].charAt(0).toLocaleUpperCase('pt-BR') + named[2].slice(1) } : { title: null, text }
}

/** Reads the changelog into versions, in file order, without the ones that have no entries. */
export function parseChangelog(source: string): Release[] {
  const releases: (Omit<Release, 'sections'> & { sections: { kind: ChangeKind; texts: string[] }[] })[] = []
  // Whether an indented line still belongs to the last entry.
  let inEntry = false

  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    const release = releases.at(-1)
    const section = release?.sections.at(-1)
    const version = VERSION_HEADING.exec(line)
    const kind = KIND_HEADING.exec(line)
    const entry = ENTRY.exec(line)
    if (inEntry && section && CONTINUATION.test(line)) {
      section.texts.push(`${section.texts.pop()} ${line.trim()}`)
      continue
    }
    inEntry = false
    if (version) {
      releases.push({ version: version[1] === UNRELEASED ? null : version[1], date: isoDate(version[2]), sections: [] })
    } else if (kind && release) {
      release.sections.push({ kind: changeKind(kind[1]), texts: [] })
    } else if (entry && section) {
      section.texts.push(entry[1].trim())
      inEntry = true
    }
  }

  return releases
    .map((release) => ({
      ...release,
      sections: release.sections
        .filter(({ texts }) => texts.length > 0)
        .map(({ kind, texts }) => ({ kind, entries: texts.map(parseEntry) })),
    }))
    .filter(({ sections }) => sections.length > 0)
}

type VersionNumbers = [major: number, minor: number, patch: number]

function versionNumbers(version: string | null): VersionNumbers | null {
  const match = STABLE_VERSION.exec(version ?? '')
  return match && [Number(match[1]), Number(match[2]), Number(match[3])]
}

function compareVersions(left: VersionNumbers, right: VersionNumbers): number {
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2]
}

/**
 * Pages of release notes for an app running `version`, newest first. Empty when
 * the changelog has no section for it. Later versions and the section in progress
 * are left out, in development too.
 */
export function releaseLines(releases: Release[], version: string): ReleaseLine[] {
  const running = releases.find((release) => release.version === version)
  if (!running) return []

  const runningNumbers = versionNumbers(version)
  const lines = new Map<string, ReleaseLine>()
  // A preview belongs to no stable minor: it gets a page of its own, on top.
  if (!runningNumbers) lines.set(version, { id: version, version, date: running.date, releases: [running] })
  const stable = releases
    .flatMap((release) => {
      const numbers = versionNumbers(release.version)
      return numbers && (!runningNumbers || compareVersions(numbers, runningNumbers) <= 0) ? [{ release, numbers }] : []
    })
    .sort((left, right) => compareVersions(right.numbers, left.numbers))
  for (const { release, numbers } of stable) {
    const minor = `${numbers[0]}.${numbers[1]}`
    const line = lines.get(minor)
    if (line) line.releases.push(release)
    else lines.set(minor, { id: minor, version: numbers.join('.'), date: release.date, releases: [release] })
  }
  return [...lines.values()]
}

const RELEASE_NOTES_ID = 'release-notes:'

/** "What is new" tab. Its content comes from `RELEASE_LINES`, not from the notification. */
export function releaseNotesNotification(version: string, date: string | null): AppNotification {
  return {
    id: `${RELEASE_NOTES_ID}${version}`,
    kind: 'update',
    date: date ?? '',
    title: localized((language) => translate(language, 'releaseNotes.title', { version })),
    message: localized(() => ''),
  }
}

export function isReleaseNotes(notification: AppNotification): boolean {
  return notification.id.startsWith(RELEASE_NOTES_ID)
}

/** Release notes built into this app. */
export const RELEASE_LINES: ReleaseLine[] = releaseLines(parseChangelog(changelog), APP_VERSION)

/** Tab of the running version; `null` when there is nothing to show for it. */
export const CURRENT_RELEASE_NOTES: AppNotification | null =
  RELEASE_LINES.length > 0 ? releaseNotesNotification(APP_VERSION, RELEASE_LINES[0].date) : null
