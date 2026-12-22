import { useEffect, useState } from 'react'
import { useLanguage } from '../i18n/use-language'
import { Button } from '../ui/Button'
import { EmptyState } from '../ui/EmptyState'
import { TitleBar } from '../ui/TitleBar'
import { Spinner } from '../ui/icons'
import './interface-crash-screen.css'

const LAST_RELOAD_KEY = 'alcy:interface-crash:last-reload'
/** Crashing again this soon means reloading does not help: the person decides. */
const RELOAD_COOLDOWN_MS = 60_000
/** Leaves time for the open tabs and the log to be written. */
const RELOAD_DELAY_MS = 800

function reloadedRecently(): boolean {
  try {
    return Date.now() - Number(window.sessionStorage.getItem(LAST_RELOAD_KEY) ?? 0) < RELOAD_COOLDOWN_MS
  } catch {
    // Without storage there is no way to tell, and a reload could repeat forever.
    return true
  }
}

interface InterfaceCrashScreenProps {
  reload?: () => void
}

/** Shown when the whole interface failed to render. Reloads it by itself once;
 * if it fails again right after, offers a button. The title bar keeps the
 * window movable and closable. */
export function InterfaceCrashScreen({ reload = () => window.location.reload() }: InterfaceCrashScreenProps) {
  const { t } = useLanguage()
  const [automatic] = useState(() => !reloadedRecently())

  useEffect(() => {
    if (!automatic) return
    const timeout = window.setTimeout(() => {
      window.sessionStorage.setItem(LAST_RELOAD_KEY, String(Date.now()))
      reload()
    }, RELOAD_DELAY_MS)
    return () => window.clearTimeout(timeout)
  }, [automatic, reload])

  return (
    <div className="interface-crash-screen">
      <TitleBar />
      <div className="interface-crash-screen-content" role="alert">
        {automatic ? (
          <EmptyState icon={<Spinner size={18} />} title={t('interfaceCrash.reloading')} />
        ) : (
          <EmptyState
            title={t('interfaceCrash.title')}
            description={t('interfaceCrash.description')}
            action={<Button variant="primary" onClick={reload}>{t('interfaceCrash.reload')}</Button>}
          />
        )}
      </div>
    </div>
  )
}
