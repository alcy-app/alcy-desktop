import type { PreparedImportDto } from '../../../bindings/prepared-import'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Button } from '../../../shared/ui/Button'
import { Modal } from '../../../shared/ui/Modal'
import { ImportNotes } from './ImportNotes'
import './import-review.css'

interface ImportNotesModalProps {
  /** Name the review showed for the import. */
  name: string
  summary: PreparedImportDto
  onClose: () => void
}

/** What an import that already finished left to review. */
export function ImportNotesModal({ name, summary, onClose }: ImportNotesModalProps) {
  const { t } = useLanguage()
  return (
    <Modal title={t('collections.importNotesTitle', { name })} closeAriaLabel={t('common.close')} onClose={onClose} className="ui-modal--form ui-modal--md import-notes-modal">
      {(requestClose) => (
        <>
          <div className="import-notes-modal-body">
            <ImportNotes summary={summary} />
          </div>
          <div className="ui-modal-actions">
            <Button variant="ghost" autoFocus onClick={requestClose}>{t('common.close')}</Button>
          </div>
        </>
      )}
    </Modal>
  )
}
