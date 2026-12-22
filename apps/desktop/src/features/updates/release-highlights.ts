import type { Theme } from '../../shared/appearance/theme'
import type { Language } from '../../shared/i18n/translations'
import type { ShortcutAction } from '../../shared/shortcuts/shortcuts'
import type { LocalizedText } from '../notifications/notifications.types'
import type { SettingsPage } from '../settings-menu/settings-navigation'
import type { ReleaseLine } from './release-notes'

/** Where "Try it" takes the person. */
export type ReleaseHighlightTarget =
  | { kind: 'action'; action: ShortcutAction }
  | { kind: 'settings'; page: SettingsPage }
  | { kind: 'recorder' }

export interface ReleaseHighlight {
  /** Name of the images in `release-media/` and of the scene that captures them. */
  id: string
  /** Bold name of the `CHANGELOG.md` entry it illustrates, which decides the version it belongs to. */
  entry: string
  /** Has an animation besides the still image. */
  animated?: boolean
  title: LocalizedText
  text: LocalizedText
  target?: ReleaseHighlightTarget
}

/**
 * Features shown with an image at the top of the release notes, in this order.
 * To add one: write its changelog entry with a bold name, describe how to show
 * it in `scripts/release-media/scenes.mjs`, run `capture.mjs` and list it here.
 * Drop old ones, with their images, when they stop being news.
 */
export const RELEASE_HIGHLIGHTS: ReleaseHighlight[] = [
  {
    id: 'command-palette',
    entry: 'Paleta de comandos',
    animated: true,
    title: { 'pt-BR': 'Paleta de comandos', en: 'Command palette' },
    text: {
      'pt-BR': 'Digite para encontrar requisições, flows, ambientes e configurações, ou para executar uma ação, sem tirar as mãos do teclado.',
      en: 'Type to find requests, flows, environments and settings, or to run an action, without leaving the keyboard.',
    },
    target: { kind: 'action', action: 'openCommandPalette' },
  },
  {
    id: 'new-look',
    entry: 'Visual renovado',
    title: { 'pt-BR': 'Visual renovado', en: 'A new look' },
    text: {
      'pt-BR': 'Telas mais organizadas, animações discretas e uma cor própria para cada método, protocolo e status.',
      en: 'Tidier screens, subtle motion and a color of its own for each method, protocol and status.',
    },
  },
  {
    id: 'floating-panels',
    entry: 'Painéis flutuantes',
    animated: true,
    title: { 'pt-BR': 'Painéis flutuantes', en: 'Floating panels' },
    text: {
      'pt-BR': 'Arraste o chat do agente ou o painel inferior pelo cabeçalho e deixe-o onde quiser. Para encaixar de volta, leve até a borda.',
      en: 'Drag the agent chat or the bottom panel by its header and leave it wherever you want. Take it to the edge to dock it again.',
    },
    target: { kind: 'recorder' },
  },
  {
    id: 'find-replace',
    entry: 'Localizar e substituir no workspace',
    title: { 'pt-BR': 'Localizar e substituir', en: 'Find and replace' },
    text: {
      'pt-BR': 'Busque um texto em collections, ambientes e abas abertas e troque só nos campos que você escolher.',
      en: 'Search collections, environments and open tabs for a text and replace it only in the fields you choose.',
    },
    target: { kind: 'action', action: 'findReplace' },
  },
  {
    id: 'har-viewer',
    entry: 'Abrir HAR no gravador',
    title: { 'pt-BR': 'Arquivos HAR no gravador', en: 'HAR files in the recorder' },
    text: {
      'pt-BR': 'Abra ou arraste um arquivo .har e veja, na linha do tempo, onde cada chamada gastou tempo.',
      en: 'Open or drop a .har file and see on the timeline where each call spent its time.',
    },
    target: { kind: 'recorder' },
  },
  {
    id: 'mcp-server',
    entry: 'Servidor MCP local',
    title: { 'pt-BR': 'Servidor MCP local', en: 'Local MCP server' },
    text: {
      'pt-BR': 'O Claude Code ou o Codex do seu terminal age no Alcy com a sua assinatura, sem chave de API e com a sua aprovação.',
      en: 'The Claude Code or Codex in your terminal works in Alcy with your own subscription, without an API key and with your approval.',
    },
    target: { kind: 'settings', page: 'agent' },
  },
]

export function highlightsOf(line: ReleaseLine): ReleaseHighlight[] {
  const names = new Set(line.releases.flatMap(({ sections }) => sections.flatMap(({ entries }) => entries.map(({ title }) => title))))
  return RELEASE_HIGHLIGHTS.filter(({ entry }) => names.has(entry))
}

export const RELEASE_MEDIA = import.meta.glob<string>('./release-media/*.webp', { eager: true, query: '?url', import: 'default' })

/** Images of a highlight; `animation` is `null` for the ones that are only a still. */
export function highlightMedia({ id, animated }: ReleaseHighlight, language: Language, theme: Theme) {
  const path = `./release-media/${id}-${language}-${theme}`
  return { still: RELEASE_MEDIA[`${path}.webp`], animation: animated ? RELEASE_MEDIA[`${path}.animated.webp`] : null }
}
