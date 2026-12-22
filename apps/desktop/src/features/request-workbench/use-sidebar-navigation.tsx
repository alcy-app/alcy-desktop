import { useMemo, type ReactNode } from 'react'
import { EXTENSION_SIDEBAR_MODULES } from '../../extensions/registry'
import { FEATURE_FLAGS } from '../../shared/feature-flags'
import { useLanguage } from '../../shared/i18n/use-language'
import { ClockIcon, ComponentsIcon, DocumentIcon, GitIcon, MonitorIcon, RobotIcon, VariablesIcon } from '../../shared/ui/icons'
import { isVersionControlEnabled } from '../../shared/version-control-enabled'
import type { SidebarModuleId } from './sidebar-modules'

export interface SidebarModuleNavigationItem {
  id: SidebarModuleId
  label: string
  icon: ReactNode
}

/** Sidebar modules this build offers, in their default order. `agentModuleLabel` is null unless the chat is docked there. */
export function useSidebarNavigation(agentModuleLabel: string | null): SidebarModuleNavigationItem[] {
  const { t, language } = useLanguage()
  return useMemo(
    () => [
      { id: 'components', label: t('components.tabLabel'), icon: <ComponentsIcon size={19} /> },
      { id: 'environments', label: t('environments.ariaLabel'), icon: <VariablesIcon size={19} /> },
      ...(FEATURE_FLAGS.valueMonitors ? [{ id: 'monitors' as const, label: t('monitors.title'), icon: <MonitorIcon size={19} /> }] : []),
      ...(FEATURE_FLAGS.documents ? [{ id: 'documents' as const, label: t('documents.label'), icon: <DocumentIcon size={19} /> }] : []),
      { id: 'history', label: t('environments.historyTab'), icon: <ClockIcon size={19} /> },
      ...(isVersionControlEnabled() ? [{ id: 'git' as const, label: t('vc.panel.title'), icon: <GitIcon size={19} /> }] : []),
      ...EXTENSION_SIDEBAR_MODULES.map((module) => ({ id: module.id, label: module.label[language], icon: module.icon })),
      ...(agentModuleLabel !== null ? [{ id: 'agent' as const, label: agentModuleLabel, icon: <RobotIcon size={19} /> }] : []),
    ],
    [t, language, agentModuleLabel],
  )
}
