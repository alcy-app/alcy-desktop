import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { ErrorBoundary } from '../../../shared/crash-recovery/ErrorBoundary'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Button } from '../../../shared/ui/Button'
import { EmptyState } from '../../../shared/ui/EmptyState'
import { IconButton } from '../../../shared/ui/IconButton'
import { CloseIcon, DetachPanelIcon, DockPanelIcon } from '../../../shared/ui/icons'
import { Tabs } from '../../../shared/ui/Tabs'
import { ConsoleLogView } from './ConsoleLogView'
import { HarRecorderView, type HarRecorderControls } from './HarRecorderView'
import type { ConsoleEntry } from '../use-console-state'
import './console-panel.css'

export type ConsolePanelTab = 'console' | 'recording' | 'findReplace'
export type ConsoleRecorderControls = HarRecorderControls

/** Same order as the status bar buttons; the panel always shows every tab. */
const PANEL_TABS: ConsolePanelTab[] = ['recording', 'console', 'findReplace']

interface ConsolePanelProps {
  entries: ConsoleEntry[]
  onClear: () => void
  onRemove: (id: string) => void
  onClose: () => void
  /** The panel is detached, floating over the window. */
  floating: boolean
  /** Detaches the panel, or docks it back at the bottom. */
  onToggleFloating: () => void
  /** Pressing the header (outside its tabs and buttons) starts moving the panel. */
  onHeaderPointerDown: (event: ReactPointerEvent<HTMLElement>) => void
  tab: ConsolePanelTab
  onTabChange: (tab: ConsolePanelTab) => void
  recorder: ConsoleRecorderControls
  /** Workspace find and replace (spec 0167); stays mounted while the panel is open. */
  findReplace: ReactNode
}

export function ConsolePanel({
  entries,
  onClear,
  onRemove,
  onClose,
  floating,
  onToggleFloating,
  onHeaderPointerDown,
  tab,
  onTabChange,
  recorder,
  findReplace,
}: ConsolePanelProps) {
  const { t } = useLanguage()
  /** An error in one tab stays in it: the rest of the app keeps working. */
  const panelError = (retry: () => void) => (
    <EmptyState
      title={t('devConsole.panelErrorTitle')}
      description={t('devConsole.panelErrorDescription')}
      action={<Button variant="ghost" size="sm" onClick={retry}>{t('common.retry')}</Button>}
    />
  )

  return (
    <div className="console-panel">
      <header className="console-panel-header panel-drag-header" onPointerDown={onHeaderPointerDown}>
        <Tabs
          tabs={PANEL_TABS.map((tabId) => ({
            id: tabId,
            label:
              tabId === 'recording' ? (
                <span className="console-panel-tab-label">
                  {recorder.recording && <span className="console-panel-rec-dot" aria-hidden="true" />}
                  {t('devConsole.recorderTab')}
                </span>
              ) : tabId === 'findReplace' ? (
                t('findReplace.tab')
              ) : (
                t('devConsole.title')
              ),
          }))}
          activeTab={tab}
          onChange={onTabChange}
          ariaLabel={t('devConsole.toolsLabel')}
          idPrefix="console-panel-"
          className="console-panel-tabs"
        />
        <div className="console-panel-actions">
          <IconButton
            icon={floating ? <DockPanelIcon size={12} /> : <DetachPanelIcon size={12} />}
            label={floating ? t('panelDock.attach') : t('panelDock.detach')}
            onClick={onToggleFloating}
          />
          <IconButton icon={<CloseIcon size={12} />} label={t('devConsole.closeAria')} onClick={onClose} />
        </div>
      </header>

      <div
        id="tabpanel-console-panel-recording"
        role="tabpanel"
        aria-labelledby="tab-console-panel-recording"
        className="console-panel-content ui-tabpanel-motion"
        hidden={tab !== 'recording'}
      >
        <ErrorBoundary area="har recorder" fallback={panelError}>
          <HarRecorderView recorder={recorder} />
        </ErrorBoundary>
      </div>
      <div
        id="tabpanel-console-panel-console"
        role="tabpanel"
        aria-labelledby="tab-console-panel-console"
        className="console-panel-content ui-tabpanel-motion"
        hidden={tab !== 'console'}
      >
        <ErrorBoundary area="console" fallback={panelError}>
          <ConsoleLogView entries={entries} onClear={onClear} onRemove={onRemove} />
        </ErrorBoundary>
      </div>
      <div
        id="tabpanel-console-panel-findReplace"
        role="tabpanel"
        aria-labelledby="tab-console-panel-findReplace"
        className="console-panel-content ui-tabpanel-motion"
        hidden={tab !== 'findReplace'}
      >
        <ErrorBoundary area="find and replace" fallback={panelError}>
          {findReplace}
        </ErrorBoundary>
      </div>
    </div>
  )
}
