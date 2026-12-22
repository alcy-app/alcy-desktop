import { useMemo, useRef, useState } from 'react'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Button } from '../../../shared/ui/Button'
import { ChevronDownIcon, ChevronRightIcon, LockIcon } from '../../../shared/ui/icons'
import { Modal } from '../../../shared/ui/Modal'
import { npmPackages, type ScriptedItem } from '../script-trust'
import './script-trust.css'

/** Items listed in the review; a workspace or collection with more shows how many were left out. */
const MAX_LISTED = 200

interface ScriptTrustDialogProps {
  title: string
  description: string
  /** Where the scripts come from (git remote or folder), when known. */
  origin?: string
  entries: ScriptedItem[]
  confirmLabel: string
  declineLabel: string
  onConfirm: () => void
  /** Also called when the dialog is closed without choosing. */
  onDecline: () => void
}

/**
 * Asks whether to trust scripts the person did not write (spec 0162). "Do not trust" is the
 * default: it has the focus, Enter does not confirm, and closing the dialog declines. The scripts,
 * and the npm packages trusting them lets the app download, can be read before deciding.
 */
export function ScriptTrustDialog({ title, description, origin, entries, confirmLabel, declineLabel, onConfirm, onDecline }: ScriptTrustDialogProps) {
  const { t } = useLanguage()
  const [showScripts, setShowScripts] = useState(false)
  const confirmed = useRef(false)
  const listed = entries.slice(0, MAX_LISTED)
  const packages = useMemo(
    () => npmPackages(entries.flatMap((entry) => [entry.preRequestScript, entry.postResponseScript])),
    [entries],
  )

  return (
    <Modal
      title={title}
      closeAriaLabel={t('common.close')}
      onClose={() => {
        if (!confirmed.current) onDecline()
      }}
      className="ui-modal--form script-trust-dialog"
    >
      {(requestClose) => (
        <>
          <p className="ui-modal-description script-trust-description">
            <LockIcon size={14} />
            <span>{description}</span>
          </p>
          {origin && <p className="script-trust-origin">{t('scriptTrust.origin', { origin })}</p>}
          {packages.length > 0 && (
            <div className="script-trust-packages">
              <p>{t('scriptTrust.npmPackages', { count: packages.length })}</p>
              <ul>
                {packages.map((name) => (
                  <li key={name}>
                    <code>{`npm:${name}`}</code>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button type="button" className="script-trust-toggle" aria-expanded={showScripts} onClick={() => setShowScripts((current) => !current)}>
            {showScripts ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
            <span>{t('scriptTrust.viewScripts', { count: entries.length })}</span>
          </button>
          {showScripts && (
            <ul className="script-trust-list">
              {listed.map(({ id, path, preRequestScript, postResponseScript }) => (
                <li key={id} className="script-trust-item">
                  <strong className="script-trust-item-name">{path.join(' / ')}</strong>
                  {preRequestScript.trim() !== '' && (
                    <ScriptCode label={t('scripts.preRequest')} code={preRequestScript} />
                  )}
                  {postResponseScript.trim() !== '' && (
                    <ScriptCode label={t('scripts.postResponse')} code={postResponseScript} />
                  )}
                </li>
              ))}
              {entries.length > listed.length && (
                <li className="script-trust-more">{t('scriptTrust.moreScripts', { count: entries.length - listed.length })}</li>
              )}
            </ul>
          )}
          <div className="ui-modal-actions">
            <Button
              variant="ghost"
              onClick={() => {
                confirmed.current = true
                onConfirm()
                requestClose()
              }}
            >
              {confirmLabel}
            </Button>
            <Button autoFocus onClick={requestClose}>
              {declineLabel}
            </Button>
          </div>
        </>
      )}
    </Modal>
  )
}

function ScriptCode({ label, code }: { label: string; code: string }) {
  return (
    <div className="script-trust-code">
      <span className="script-trust-code-label">{label}</span>
      <pre>{code}</pre>
    </div>
  )
}
