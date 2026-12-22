import { useEffect, useId, useState } from 'react'
import { onFileDrop } from '../../../bindings/on-file-drop'
import { pickImportFiles, pickImportFolder } from '../../../bindings/pick-import-file'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Button } from '../../../shared/ui/Button'
import { Field } from '../../../shared/ui/Field'
import { ImportIcon, Spinner } from '../../../shared/ui/icons'
import { Input } from '../../../shared/ui/Input'
import { LoadingBar } from '../../../shared/ui/LoadingBar'
import { Tabs } from '../../../shared/ui/Tabs'
import { Textarea } from '../../../shared/ui/Textarea'

type ImportTab = 'file' | 'url' | 'code'

interface ImportSourceStepProps {
  loading: boolean
  /** File being read, in a batch. */
  progress: { current: number; total: number } | null
  onPaths: (paths: string[]) => void
  onUrl: (url: string) => void
  onText: (content: string) => void
  /** The source changed: what was read from the other one no longer applies. */
  onTabChange: () => void
}

/** Where the import comes from: files or a folder, a URL, or pasted text. */
export function ImportSourceStep({ loading, progress, onPaths, onUrl, onText, onTabChange }: ImportSourceStepProps) {
  const { t } = useLanguage()
  const fieldId = useId()
  const [activeTab, setActiveTab] = useState<ImportTab>('file')
  const [dragOver, setDragOver] = useState(false)
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')

  useEffect(() => {
    if (activeTab !== 'file') return
    let unlisten: (() => void) | undefined
    let stopped = false
    void onFileDrop((event) => {
      if (event.type === 'drop') {
        setDragOver(false)
        onPaths(event.paths)
      } else {
        setDragOver(event.type === 'enter' || event.type === 'over')
      }
    }).then((stop) => {
      if (stopped) stop()
      else unlisten = stop
    })
    return () => {
      stopped = true
      unlisten?.()
    }
  }, [activeTab, onPaths])

  const changeTab = (tab: ImportTab) => {
    if (loading || tab === activeTab) return
    setActiveTab(tab)
    onTabChange()
  }

  return (
    <>
      <p className="ui-modal-description">{t('collections.importModalDescription')}</p>
      <Tabs<ImportTab>
        ariaLabel={t('collections.importModalTitle')}
        idPrefix={`${fieldId}-`}
        activeTab={activeTab}
        onChange={changeTab}
        tabs={[
          { id: 'file', label: t('collections.importFileTab'), disabled: loading },
          { id: 'url', label: t('collections.importUrlTab'), disabled: loading },
          { id: 'code', label: t('collections.importCodeTab'), disabled: loading },
        ]}
      />
      {loading && <LoadingBar />}
      <div
        id={`tabpanel-${fieldId}-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`tab-${fieldId}-${activeTab}`}
        className={activeTab === 'url' ? 'import-modal-panel import-modal-panel--compact' : 'import-modal-panel'}
      >
        {activeTab === 'file' && (
          <>
            <div className={dragOver ? 'import-modal-dropzone import-modal-dropzone--over' : 'import-modal-dropzone'}>
              {loading ? (
                <p className="import-modal-dropzone-hint import-modal-dropzone-loading">
                  <Spinner size={16} />
                  {progress && progress.total > 1 ? t('collections.importReviewProgress', progress) : t('collections.importReviewing')}
                </p>
              ) : (
                <div className="import-modal-dropzone-content">
                  <ImportIcon size={20} />
                  <p className="import-modal-dropzone-hint">
                    {t('collections.importDropHint')}{' '}
                    <button type="button" className="import-modal-choose-link" onClick={() => void pickImportFiles().then((paths) => onPaths(paths))}>
                      {t('collections.importChooseFileLink')}
                    </button>{' '}
                    {t('collections.importChooseFolderSeparator')}{' '}
                    <button
                      type="button"
                      className="import-modal-choose-link"
                      onClick={() => void pickImportFolder().then((folder) => { if (folder) onPaths([folder]) })}
                    >
                      {t('collections.importChooseFolderLink')}
                    </button>
                  </p>
                </div>
              )}
            </div>
            <div className="import-modal-formats">
              <p>{t('collections.importFormats')}</p>
              <p>{t('collections.importFolderHint')}</p>
            </div>
          </>
        )}
        {activeTab === 'url' && (
          <>
            <Field label={t('collections.importUrlLabel')} htmlFor={`${fieldId}-url`}>
              <Input
                id={`${fieldId}-url`}
                mono
                spellCheck={false}
                value={url}
                placeholder={t('collections.importUrlPlaceholder')}
                onChange={(event) => setUrl(event.target.value)}
              />
            </Field>
            <div className="ui-modal-actions">
              <Button onClick={() => onUrl(url.trim())} isLoading={loading} disabled={!url.trim() || loading}>
                {t('collections.importReviewAction')}
              </Button>
            </div>
          </>
        )}
        {activeTab === 'code' && (
          <>
            <Field label={t('collections.importCodeLabel')} htmlFor={`${fieldId}-code`} className="import-modal-field--grow">
              <Textarea
                id={`${fieldId}-code`}
                mono
                className="import-modal-code-textarea"
                value={code}
                placeholder={t('collections.importCodePlaceholder')}
                onChange={(event) => setCode(event.target.value)}
              />
            </Field>
            <div className="ui-modal-actions">
              <Button onClick={() => onText(code)} isLoading={loading} disabled={!code.trim() || loading}>
                {t('collections.importReviewAction')}
              </Button>
            </div>
          </>
        )}
      </div>
    </>
  )
}
