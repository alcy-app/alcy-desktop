import { useLanguage } from '../../../shared/i18n/use-language'
import { ShortcutKeys } from '../../../shared/shortcuts/ShortcutKeys'
import { useShortcuts } from '../../../shared/shortcuts/use-shortcuts'
import { SendIcon } from '../../../shared/ui/icons'
import { EmptyState } from '../../../shared/ui/EmptyState'

/** Before the first send: says where the response goes and how to send from the keyboard. */
export function ResponseIdle() {
  const { t } = useLanguage()
  const { bindings } = useShortcuts()
  // Plain Enter only works in the URL field; the one with a modifier works anywhere.
  const combo = bindings.sendRequest.find((candidate) => candidate.ctrl || candidate.alt)
  return (
    <EmptyState
      icon={<SendIcon size={22} />}
      title={t('response.none')}
      action={combo && (
        <p className="rw-response-idle-hint">
          {t('response.sendHint')} <ShortcutKeys combo={combo} />
        </p>
      )}
    />
  )
}
