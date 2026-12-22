import { useCallback, useState } from 'react'
import { useLanguage } from '../../../shared/i18n/use-language'
import { MenuItem, OptionsMenu } from '../../../shared/ui/Menu'
import { ShareIcon } from '../../../shared/ui/icons'

interface ShareMenuProps {
  onShareAsCode: () => void
  onShareAsImage?: () => void
}

/** Request sharing menu, in a portal outside the clipped breadcrumb. */
export function ShareMenu({ onShareAsCode, onShareAsImage }: ShareMenuProps) {
  const { t } = useLanguage()
  const [isOpen, setIsOpen] = useState(false)
  const close = useCallback(() => setIsOpen(false), [])

  const select = (action: () => void) => {
    close()
    action()
  }

  return (
    <OptionsMenu
      label={t('share.buttonAria')}
      isOpen={isOpen}
      onToggle={() => setIsOpen((current) => !current)}
      onClose={close}
      menuPortal
      buttonClassName="ui-button ui-button--ghost ui-button--sm rw-share-button"
      icon={
        <>
          <ShareIcon size={12} />
          <span className="ui-button-label">{t('share.button')}</span>
        </>
      }
    >
      <MenuItem label={t('share.menu.code')} onSelect={() => select(onShareAsCode)} />
      {onShareAsImage && <MenuItem label={t('share.menu.image')} onSelect={() => select(onShareAsImage)} />}
    </OptionsMenu>
  )
}
