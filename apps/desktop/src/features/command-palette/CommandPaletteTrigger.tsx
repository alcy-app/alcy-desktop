import { useLanguage } from '../../shared/i18n/use-language'
import { ShortcutKeys } from '../../shared/shortcuts/ShortcutKeys'
import { useShortcuts } from '../../shared/shortcuts/use-shortcuts'
import { SearchIcon } from '../../shared/ui/icons'
import './command-palette.css'

/** Title bar entry to the command palette; it also teaches the shortcut. */
export function CommandPaletteTrigger({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const { t } = useLanguage()
  const { bindings } = useShortcuts()
  const combo = bindings.openCommandPalette[0]
  return (
    <button
      type="button"
      className="command-palette-trigger"
      aria-label={t('commandPalette.triggerAria')}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onOpen}
    >
      <SearchIcon size={14} />
      <span className="command-palette-trigger-text">{t('commandPalette.trigger')}</span>
      {combo && <ShortcutKeys combo={combo} />}
    </button>
  )
}
