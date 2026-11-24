import { useLanguage } from '../../../shared/i18n/use-language'
import { Button } from '../../../shared/ui/Button'
import { Spinner } from '../../../shared/ui/icons'
import { LoadingBar } from '../../../shared/ui/LoadingBar'
import { Modal } from '../../../shared/ui/Modal'
import './import-progress-modal.css'

interface ImportProgressModalProps {
  /** Position of the import being written, starting at 1. */
  current: number
  total: number
  /** Name of the file (or source) being written. */
  source: string
  /** The modal closed (button, Escape or backdrop): the import goes on in the background. */
  onBackground: () => void
}

/**
 * Blocks the app while a confirmed import is written to the workspace, so
 * nothing changes behind it. Closing it sends the import to the background,
 * where the status bar keeps its progress.
 */
export function ImportProgressModal({ current, total, source, onBackground }: ImportProgressModalProps) {
  const { t } = useLanguage()
  return (
    <Modal
      title={t('collections.importProgressTitle')}
      closeAriaLabel={t('collections.importInBackground')}
      onClose={onBackground}
      className="ui-modal--form ui-modal--md import-progress-modal"
    >
      {(requestClose) => (
        <>
          <div className="import-progress-modal-status" role="status" aria-live="polite">
            <Spinner size={18} />
            <div className="import-progress-modal-text">
              <strong>{total > 1 ? t('collections.importingProgress', { current, total }) : t('collections.importing')}</strong>
              <span className="import-progress-modal-source" title={source}>{source}</span>
            </div>
          </div>
          <LoadingBar />
          <p className="ui-modal-description">{t('collections.importBackgroundHint')}</p>
          <div className="ui-modal-actions">
            <Button variant="ghost" autoFocus onClick={requestClose}>{t('collections.importInBackground')}</Button>
          </div>
        </>
      )}
    </Modal>
  )
}
