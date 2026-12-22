import type { ReactNode } from 'react'
import type { FlowFolderDto } from '../../bindings/list-flows'
import type { MockServerSummaryDto } from '../../bindings/mock-servers'
import type { TranslationKey, TranslationParams } from '../../shared/i18n/translations'
import type { KeyCombo, ShortcutAction, ShortcutBindings } from '../../shared/shortcuts/shortcuts'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FlowIcon,
  FolderIcon,
  GearIcon,
  ImportIcon,
  LoadTestIcon,
  MockServerIcon,
  PanelLeftIcon,
  PlusIcon,
  ReplaceIcon,
  RobotIcon,
  SaveIcon,
  SearchIcon,
  SendIcon,
  VariablesIcon,
} from '../../shared/ui/icons'
import type { EnvironmentState } from '../environments/environments.types'
import type { FlowState } from '../flows/flows.types'
import type { TreeNode } from '../request-workbench/collection-tree'
import { RequestMethodBadge } from '../request-workbench/components/RequestMethodBadge'
import type { SidebarModuleId } from '../request-workbench/sidebar-modules'
import { pageAvailable, SETTINGS_INDEX, SETTINGS_PAGES, type SettingsPage } from '../settings-menu/settings-navigation'
import type { Searchable } from './palette-search'

type Translate = (key: TranslationKey, params?: TranslationParams) => string

/** What choosing an item does; the workbench carries it out. */
export type PaletteTarget =
  | { kind: 'action'; action: ShortcutAction }
  | { kind: 'module'; module: SidebarModuleId }
  | { kind: 'settings'; page: SettingsPage }
  | { kind: 'request'; requestId: string }
  | { kind: 'flow'; flowId: string }
  | { kind: 'environment'; environmentId: string }
  | { kind: 'mockServer'; serverId: string; name: string }

export interface PaletteItem extends Searchable {
  /** Stable across sessions: recents refer to it. */
  id: string
  /** Where it lives or what it is, next to the label. */
  detail: string | null
  icon: ReactNode
  combo: KeyCombo | null
  target: PaletteTarget
}

export interface PaletteModule {
  id: SidebarModuleId
  label: string
  icon: ReactNode
}

export interface PaletteContent {
  collections: TreeNode[]
  flows: FlowState[]
  flowFolders: FlowFolderDto[]
  environments: EnvironmentState[]
  activeEnvironmentId: string | null
  mockServers: MockServerSummaryDto[]
}

const ACTION_ICONS: Partial<Record<ShortcutAction, ReactNode>> = {
  sendRequest: <SendIcon />,
  saveRequest: <SaveIcon />,
  newRequest: <PlusIcon />,
  nextTab: <ChevronRightIcon />,
  previousTab: <ChevronLeftIcon />,
  newCollection: <FolderIcon />,
  importCollections: <ImportIcon />,
  searchCollections: <SearchIcon />,
  toggleSidebar: <PanelLeftIcon />,
  toggleAgentPanel: <RobotIcon />,
  findReplace: <ReplaceIcon />,
  openSettings: <GearIcon />,
}

export function actionItems(actions: ShortcutAction[], bindings: ShortcutBindings, t: Translate): PaletteItem[] {
  return actions.map((action) => ({
    id: `action:${action}`,
    label: t(`settings.shortcuts.action.${action}`),
    keywords: '',
    detail: null,
    icon: ACTION_ICONS[action] ?? null,
    combo: bindings[action][0] ?? null,
    target: { kind: 'action', action },
  }))
}

/** Sidebar modules and Settings pages. */
export function destinationItems(modules: PaletteModule[], t: Translate): PaletteItem[] {
  const moduleDetail = t('commandPalette.detail.module')
  const settingsDetail = t('commandPalette.detail.settings')
  return [
    ...modules.map((module): PaletteItem => ({
      id: `module:${module.id}`,
      label: module.label,
      keywords: moduleDetail,
      detail: moduleDetail,
      icon: module.icon,
      combo: null,
      target: { kind: 'module', module: module.id },
    })),
    ...SETTINGS_PAGES.filter(({ key: page }) => pageAvailable(page)).map(({ key: page, icon: PageIcon }): PaletteItem => {
      // The settings inside a page find it too: "theme" leads to Interface.
      const settings = SETTINGS_INDEX.filter((entry) => entry.page === page && (entry.available?.() ?? true))
      return {
        id: `settings:${page}`,
        label: t(`settings.category.${page}`),
        keywords: [settingsDetail, ...settings.flatMap((entry) => [t(entry.label), entry.keywords ?? ''])].join(' '),
        detail: settingsDetail,
        icon: <PageIcon />,
        combo: null,
        target: { kind: 'settings', page },
      }
    }),
  ]
}

function requestItems(nodes: TreeNode[], parents: string[]): PaletteItem[] {
  return nodes.flatMap((node) => {
    const path = [...parents, node.name]
    const detail = path.join(' / ')
    return [
      ...node.requests.map((request): PaletteItem => ({
        id: `request:${request.id}`,
        label: request.name,
        keywords: `${detail} ${request.content.endpointUrl}`,
        detail,
        icon: <RequestMethodBadge protocol={request.protocol} method={request.content.method} />,
        combo: null,
        target: { kind: 'request', requestId: request.id },
      })),
      ...requestItems(node.folders, path),
    ]
  })
}

function flowItems(flows: FlowState[], folders: FlowFolderDto[], t: Translate): PaletteItem[] {
  const folderOf = new Map(folders.flatMap((folder) => folder.flowIds.map((id) => [id, folder.name] as const)))
  return flows.map((flow) => {
    const loadTest = flow.executionKind === 'load'
    const type = t(loadTest ? 'commandPalette.detail.loadTest' : 'commandPalette.detail.flow')
    const folder = folderOf.get(flow.id)
    const detail = folder === undefined ? type : `${type} / ${folder}`
    return {
      id: `flow:${flow.id}`,
      label: flow.name,
      keywords: detail,
      detail,
      icon: loadTest ? <LoadTestIcon /> : <FlowIcon />,
      combo: null,
      target: { kind: 'flow', flowId: flow.id },
    }
  })
}

function environmentItems(environments: EnvironmentState[], activeEnvironmentId: string | null, t: Translate): PaletteItem[] {
  return environments.map((environment) => {
    const detail = t(environment.id === activeEnvironmentId ? 'commandPalette.detail.activeEnvironment' : 'commandPalette.detail.environment')
    return {
      id: `environment:${environment.id}`,
      label: environment.name,
      keywords: detail,
      detail,
      icon: <VariablesIcon />,
      combo: null,
      target: { kind: 'environment', environmentId: environment.id },
    }
  })
}

function mockServerItems(servers: MockServerSummaryDto[], t: Translate): PaletteItem[] {
  return servers.map((server) => {
    const detail = `${t('commandPalette.detail.mockServer')} / localhost:${server.port}`
    return {
      id: `mockServer:${server.id}`,
      label: server.name,
      keywords: detail,
      detail,
      icon: <MockServerIcon />,
      combo: null,
      target: { kind: 'mockServer', serverId: server.id, name: server.name },
    }
  })
}

/** What the user created in the workspace; only listed while searching. */
export function contentItems(content: PaletteContent, t: Translate): PaletteItem[] {
  return [
    ...requestItems(content.collections, []),
    ...flowItems(content.flows, content.flowFolders, t),
    ...environmentItems(content.environments, content.activeEnvironmentId, t),
    ...mockServerItems(content.mockServers, t),
  ]
}
