import { useState } from 'react'
import type { WorkspaceDto } from '../../bindings/create-workspace'
import { FEATURE_FLAGS } from '../../shared/feature-flags'
import { useLanguage } from '../../shared/i18n/use-language'
import { Button } from '../../shared/ui/Button'
import { ChevronRightIcon, FolderIcon } from '../../shared/ui/icons'
import { InlineAlert } from '../../shared/ui/InlineAlert'
import { TitleBar } from '../../shared/ui/TitleBar'
import { workspaceErrorMessageKey } from '../../shared/workspace-command-error'
import { ImportWorkspaceDialog } from '../../shared/workspace-import/ImportWorkspaceDialog'
import { useStartScreenState } from './use-start-screen-state'
import alcyIcon from '../../assets/alcy-icon.svg'
import './start-screen.css'

interface StartScreenProps {
  onWorkspaceReady: (workspace: WorkspaceDto) => void
}

export function StartScreen({ onWorkspaceReady }: StartScreenProps) {
  const { t } = useLanguage()
  const { recentWorkspaces, busy, error, create, openPicked, openRecent } = useStartScreenState(onWorkspaceReady)
  const hasRecent = recentWorkspaces.length > 0
  const [importDialogOpen, setImportDialogOpen] = useState(false)

  return (
    <div className="start-screen-shell">
      <TitleBar />
      <div className="start-screen">
        <main className={hasRecent ? 'start-screen-content start-screen-content--recent' : 'start-screen-content'}>
          <header className="start-screen-header">
            <img className="start-screen-logo" src={alcyIcon} alt="" aria-hidden="true" />
            <div>
              <h1 className="start-screen-brand">Alcy</h1>
              <p className="start-screen-tagline">{t('startScreen.tagline')}</p>
            </div>
          </header>

          {error && (
            <InlineAlert className="start-screen-error">
              {t(workspaceErrorMessageKey(error), { message: error.message })}
            </InlineAlert>
          )}

          {hasRecent && (
            <section className="start-screen-recent" aria-labelledby="start-screen-recent-title">
              <h2 id="start-screen-recent-title" className="start-screen-recent-title">{t('startScreen.recentTitle')}</h2>
              <ul className="start-screen-recent-list">
                {recentWorkspaces.map((workspace) => (
                  <li key={workspace.rootPath}>
                    <button
                      type="button"
                      className="start-screen-recent-item"
                      onClick={() => void openRecent(workspace.rootPath)}
                      disabled={busy !== 'idle'}
                      aria-label={t('startScreen.openRecentAria', { name: workspace.name })}
                      title={workspace.rootPath}
                    >
                      <FolderIcon size={16} className="start-screen-recent-icon" />
                      <span className="start-screen-recent-text">
                        <span className="start-screen-recent-name">{workspace.name}</span>
                        <span className="start-screen-recent-path">{workspace.rootPath}</span>
                      </span>
                      <ChevronRightIcon size={12} className="start-screen-recent-arrow" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="start-screen-actions">
            <Button variant="primary" size="md" onClick={() => void create()} disabled={busy !== 'idle'} isLoading={busy === 'creating'}>
              {busy === 'creating' ? t('startScreen.creating') : t('startScreen.createButton')}
            </Button>
            <Button
              variant="ghost"
              size="md"
              onClick={() => (FEATURE_FLAGS.localGit ? setImportDialogOpen(true) : void openPicked())}
              disabled={busy !== 'idle'}
              isLoading={busy === 'opening'}
            >
              {busy === 'opening' ? t('startScreen.opening') : t('startScreen.openButton')}
            </Button>
            <p className="start-screen-note">{t('startScreen.footerNote')}</p>
          </div>
        </main>
        {importDialogOpen && (
          <ImportWorkspaceDialog onClose={() => setImportDialogOpen(false)} onWorkspaceReady={onWorkspaceReady} />
        )}
      </div>
    </div>
  )
}
