import { useLanguage } from '../i18n/use-language'

/** Shown when no option matches the typed text. */
export function SelectPopupEmpty() {
  const { t } = useLanguage()
  return <p className="ui-select-popup-empty">{t('common.noMatches')}</p>
}
