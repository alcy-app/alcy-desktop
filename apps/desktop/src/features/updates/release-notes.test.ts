import { describe, expect, it } from 'vitest'
import changelog from '../../../../../CHANGELOG.md?raw'
import { APP_VERSION } from '../../shared/app-version'
import { highlightMedia, highlightsOf, RELEASE_HIGHLIGHTS, RELEASE_MEDIA } from './release-highlights'
import { isReleaseNotes, parseChangelog, RELEASE_LINES, releaseLines, releaseNotesNotification } from './release-notes'
import { markReleaseNotesSeen } from './release-notes-storage'

const CHANGELOG = `# Changelog

Introdução.

## Unreleased

### Added

- Em andamento.

## [0.4.0-beta.1] - 30/09/2026

### Added

- **Histórico de envios**: lista os envios.

## [0.3.1] - 2026-09-29

### Fixed

- Correção do patch.

## [0.3.0] - 2026-09-28

### Added

- Novidade do minor,
  que continua na linha de baixo.

### Outros

- Seção com nome desconhecido.

## [0.2.0] - 2026-09-25

### Fixed

- Correção.

## [0.1.0]

[0.2.0]: https://git.example.com/alcy/-/releases/v0.2.0
`

const releases = parseChangelog(CHANGELOG)
const versionsOf = (version: string) =>
  releaseLines(releases, version).map((line) => line.releases.map((release) => release.version))

describe('parseChangelog', () => {
  it('reads versions, dates, kinds and named entries', () => {
    expect(releases.map(({ version, date }) => [version, date])).toEqual([
      [null, null],
      ['0.4.0-beta.1', '2026-09-30'],
      ['0.3.1', '2026-09-29'],
      ['0.3.0', '2026-09-28'],
      // 0.1.0 has only link definitions, so there is nothing to show.
      ['0.2.0', '2026-09-25'],
    ])
    expect(releases[1].sections).toEqual([{ kind: 'added', entries: [{ title: 'Histórico de envios', text: 'Lista os envios.' }] }])
  })

  it('joins wrapped entries and keeps the ones under an unknown heading', () => {
    expect(releases[3].sections).toEqual([
      { kind: 'added', entries: [{ title: null, text: 'Novidade do minor, que continua na linha de baixo.' }] },
      { kind: 'changed', entries: [{ title: null, text: 'Seção com nome desconhecido.' }] },
    ])
  })
})

describe('releaseLines', () => {
  it('groups the patches of a minor and lists the earlier minors, never the later ones', () => {
    expect(versionsOf('0.3.1')).toEqual([['0.3.1', '0.3.0'], ['0.2.0']])
    expect(versionsOf('0.3.0')).toEqual([['0.3.0'], ['0.2.0']])
  })

  it('gives a preview a page of its own', () => {
    expect(versionsOf('0.4.0-beta.1')).toEqual([['0.4.0-beta.1'], ['0.3.1', '0.3.0'], ['0.2.0']])
  })

  it('has nothing for a version without a section', () => {
    expect(versionsOf('9.9.9')).toEqual([])
    expect(versionsOf('0.1.0')).toEqual([])
  })

  it('never shows the section in progress', () => {
    for (const version of ['0.2.0', '0.3.1', '0.4.0-beta.1', '9.9.9']) expect(versionsOf(version).flat()).not.toContain(null)
    expect(RELEASE_LINES[0].version).toBe(APP_VERSION)
    expect(RELEASE_LINES.flatMap((line) => line.releases.map((release) => release.version))).not.toContain(null)
  })
})

describe('release highlights', () => {
  const entryNames = parseChangelog(changelog).flatMap(({ sections }) => sections.flatMap(({ entries }) => entries.map(({ title }) => title)))

  it.each(RELEASE_HIGHLIGHTS.map((highlight) => [highlight.id, highlight] as const))('%s names one changelog entry and has every image', (_id, highlight) => {
    expect(entryNames.filter((name) => name === highlight.entry)).toHaveLength(1)
    for (const language of ['pt-BR', 'en'] as const) for (const theme of ['light', 'dark'] as const) {
      const { still, animation } = highlightMedia(highlight, language, theme)
      expect(still).toBeTruthy()
      if (highlight.animated) expect(animation).toBeTruthy()
    }
  })

  it('ships no image without a highlight', () => {
    const expected = RELEASE_HIGHLIGHTS.reduce((count, { animated }) => count + (animated ? 8 : 4), 0)
    expect(Object.keys(RELEASE_MEDIA)).toHaveLength(expected)
  })

  it('belongs to the version whose changelog has its entry', () => {
    const [entry] = RELEASE_HIGHLIGHTS
    const source = `## [2.0.0] - 2027-01-02\n\n### Added\n\n- **${entry.entry}**: texto.\n\n## [1.0.0] - 2027-01-01\n\n### Added\n\n- Outra.\n`
    expect(releaseLines(parseChangelog(source), '2.0.0').map((line) => highlightsOf(line))).toEqual([[entry], []])
  })
})

describe('releaseNotesNotification', () => {
  it('names the tab in both languages', () => {
    const notification = releaseNotesNotification('0.2.0', '2026-09-25')

    expect(notification).toMatchObject({
      id: 'release-notes:0.2.0',
      kind: 'update',
      date: '2026-09-25',
      title: { 'pt-BR': 'Novidades da versão 0.2.0', en: 'What is new in 0.2.0' },
    })
    expect(isReleaseNotes(notification)).toBe(true)
    expect(isReleaseNotes({ ...notification, id: 'update:0.2.0' })).toBe(false)
  })
})

describe('markReleaseNotesSeen', () => {
  it('only returns true the first time each version opens', () => {
    window.localStorage.removeItem('alcy:release-notes:seen-version')

    expect(markReleaseNotesSeen('0.4.0')).toBe(true)
    expect(markReleaseNotesSeen('0.4.0')).toBe(false)
    expect(markReleaseNotesSeen('0.4.1')).toBe(true)
  })
})
