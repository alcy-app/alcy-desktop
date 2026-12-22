import { useState } from 'react'
import type { PreparedImportDto } from '../../../bindings/prepared-import'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Badge } from '../../../shared/ui/Badge'
import { CheckIcon } from '../../../shared/ui/icons'
import { groupImportWarnings, reviewPoints, SCRIPT_PHASE_KEYS, WARNING_KEYS } from '../import-review'

/** Entries of a group shown before asking for the rest. */
const COLLAPSED_ENTRIES = 5

interface NoteEntry {
  path: string
  detail: string
}

/** What did not come over as it was, and what each thing means. */
export function ImportNotes({ summary }: { summary: PreparedImportDto }) {
  const { t } = useLanguage()
  const scripts = summary.scripts.filter((script) => script.status === 'needsReview')

  if (reviewPoints(summary) === 0) {
    return (
      <p className="import-notes-clear">
        <CheckIcon size={14} />
        <span>{t('collections.importNotesClear')}</span>
      </p>
    )
  }

  return (
    <div className="import-notes">
      {groupImportWarnings(summary.warnings).map((group) => (
        <NoteGroup key={group.code} blocked={group.severity === 'blocked'} title={t(WARNING_KEYS[group.code])} entries={group.entries} />
      ))}
      {scripts.length > 0 && (
        <NoteGroup
          title={t('collections.importNote.scripts')}
          entries={scripts.map((script) => ({ path: script.path, detail: t(SCRIPT_PHASE_KEYS[script.phase]) }))}
        />
      )}
      {summary.warningCount > summary.warnings.length && (
        <p className="import-review-hint">
          {t('collections.importNotesPartial', { shown: summary.warnings.length, total: summary.warningCount })}
        </p>
      )}
    </div>
  )
}

function NoteGroup({ title, blocked = false, entries }: { title: string; blocked?: boolean; entries: NoteEntry[] }) {
  const { t } = useLanguage()
  const [expanded, setExpanded] = useState(false)
  const shown = expanded ? entries : entries.slice(0, COLLAPSED_ENTRIES)
  return (
    <section className="import-notes-group">
      <header className="import-notes-group-header">
        <Badge tone={blocked ? 'error' : 'warning'}>{t(blocked ? 'collections.importNoteBlocked' : 'collections.importNoteAttention')}</Badge>
        <span>{title}</span>
      </header>
      <ul>
        {shown.map((entry, index) => (
          <li key={index}>
            <span className="import-notes-path">{entry.path}</span>
            {entry.detail && <code>{entry.detail}</code>}
          </li>
        ))}
      </ul>
      {entries.length > COLLAPSED_ENTRIES && (
        <button type="button" className="import-notes-more" aria-expanded={expanded} onClick={() => setExpanded((current) => !current)}>
          {expanded ? t('collections.importNotesLess') : t('collections.importNotesMore', { count: entries.length - COLLAPSED_ENTRIES })}
        </button>
      )}
    </section>
  )
}
