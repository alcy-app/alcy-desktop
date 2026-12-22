import type { TranslationKey, TranslationParams } from '../i18n/translations'
import { comboParts, isMouseKey, type KeyCombo } from './shortcuts'

type Translate = (key: TranslationKey, params?: TranslationParams) => string

/** The parts of the combination as the user reads them: mouse buttons are
 * translated, keys stay as they are. */
export function comboDisplayParts(combo: KeyCombo, t: Translate): string[] {
  return comboParts(combo).map((part) => (isMouseKey(part) ? t(`settings.shortcuts.mouse.${part}`) : part))
}

export function formatComboForDisplay(combo: KeyCombo, t: Translate): string {
  return comboDisplayParts(combo, t).join('+')
}
