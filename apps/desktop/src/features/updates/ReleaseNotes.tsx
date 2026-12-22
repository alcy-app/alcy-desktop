import { useMemo, useRef, useState } from 'react'
import type { Language } from '../../shared/i18n/translations'
import { useLanguage } from '../../shared/i18n/use-language'
import { Select } from '../../shared/ui/Select'
import { ReleaseChanges } from './ReleaseChanges'
import { ReleaseHighlights } from './ReleaseHighlights'
import { highlightsOf, type ReleaseHighlightTarget } from './release-highlights'
import type { ReleaseLine } from './release-notes'
import './release-notes.css'

interface ReleaseNotesProps {
  /** At least one, newest first; the first one opens. */
  lines: ReleaseLine[]
  /** Takes the person to a highlighted feature. */
  onTry?: (target: ReleaseHighlightTarget) => void
}

function longDate(iso: string, language: Language) {
  return new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso))
}

/** "What is new" tab: the main features at work and every change of a version. */
export function ReleaseNotes({ lines, onTry }: ReleaseNotesProps) {
  const { language, t } = useLanguage()
  const [lineId, setLineId] = useState(lines[0].id)
  const line = lines.find((candidate) => candidate.id === lineId) ?? lines[0]

  return (
    <article className="release-notes">
      <div className="release-notes-content">
        <header className="release-header">
          <div>
            <h1>{t('releaseNotes.title', { version: line.version })}</h1>
            {line.date && <time dateTime={line.date}>{longDate(line.date, language)}</time>}
          </div>
          {lines.length > 1 && (
            <label className="release-version">
              <span>{t('releaseNotes.version')}</span>
              <Select value={line.id} onChange={(event) => setLineId(event.target.value)}>
                {lines.map(({ id, version }) => (
                  <option key={id} value={id}>{version}</option>
                ))}
              </Select>
            </label>
          )}
        </header>
        <ReleaseBody key={line.id} line={line} onTry={onTry} />
      </div>
    </article>
  )
}

function ReleaseBody({ line, onTry }: { line: ReleaseLine; onTry?: ReleaseNotesProps['onTry'] }) {
  const highlights = useMemo(() => highlightsOf(line), [line])
  const [activeId, setActiveId] = useState(highlights[0]?.id ?? '')
  const activeTabRef = useRef<HTMLButtonElement>(null)
  const showcaseRef = useRef<HTMLDivElement>(null)

  const showHighlight = (id: string) => {
    setActiveId(id)
    showcaseRef.current?.scrollIntoView?.({ block: 'start' })
    // After the choice renders, so the focus lands on its tab.
    requestAnimationFrame(() => activeTabRef.current?.focus({ preventScroll: true }))
  }

  return (
    <>
      {highlights.length > 0 && (
        <div ref={showcaseRef} className="release-showcase-anchor">
          <ReleaseHighlights highlights={highlights} activeId={activeId} onSelect={setActiveId} onTry={onTry} activeTabRef={activeTabRef} />
        </div>
      )}
      <ReleaseChanges line={line} highlights={highlights} onShowHighlight={showHighlight} />
    </>
  )
}
