import { useEffect, useLayoutEffect } from 'react'
import { usePanelHost } from '../../shared/panel-dock/use-panel-host'

/**
 * The element the agent panel renders into, moved into `target` — beside the
 * main area, below it, or a sidebar module (spec 0143) — without remounting.
 */
export function useAgentPanelHost(target: HTMLElement | null): HTMLDivElement {
  const { element, attach } = usePanelHost('agent-panel-host')

  useLayoutEffect(() => attach(target), [attach, target])

  // The workbench going away takes the panel with it.
  useEffect(() => () => element.remove(), [element])

  return element
}
