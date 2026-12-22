import { Fragment } from 'react'
import { useLanguage } from '../../shared/i18n/use-language'
import type { KeyCombo } from '../../shared/shortcuts/shortcuts'
import { Kbd } from '../../shared/ui/Kbd'
import { comboDisplayParts } from './shortcut-display'

/** Draws the combination as separate keys: `Ctrl` + `S`, or `Ctrl` + `Right click`. */
export function ShortcutKeys({ combo }: { combo: KeyCombo }) {
  const { t } = useLanguage()
  return (
    <span className="settings-keys">
      {comboDisplayParts(combo, t).map((part, index) => (
        <Fragment key={part}>
          {index > 0 && (
            <span className="settings-keys-plus" aria-hidden="true">
              +
            </span>
          )}
          <Kbd>{part}</Kbd>
        </Fragment>
      ))}
    </span>
  )
}
