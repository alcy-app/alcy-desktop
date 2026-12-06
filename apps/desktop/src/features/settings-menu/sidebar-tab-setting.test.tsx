import { fireEvent, render, screen, waitFor } from '../../test-utils'
import { describe, expect, it, vi } from 'vitest'
import { RequestSettings } from './GeneralSection'
import { SettingsPage } from './SettingsPage'
import { SETTINGS_INDEX } from './settings-navigation'

function renderSettings() {
  return render(
    <SettingsPage page="requests" active id="requests">
      <RequestSettings
        saved={{ requestTimeoutSeconds: 60, responseSizeLimitMb: 50, historyRetentionDays: 7, saveHistoryResponses: false, k6ImportLimitKb: 512 }}
        loadError={null}
        save={vi.fn()}
      />
    </SettingsPage>,
  )
}

describe('sidebar tab setting', () => {
  it('stages changes, persists on Apply and restores the disabled default', async () => {
    const { unmount } = renderSettings()
    const name = 'Sempre abrir em uma nova aba'
    expect(screen.getByRole('checkbox', { name })).not.toBeChecked()
    fireEvent.click(screen.getByRole('checkbox', { name }))
    expect(window.localStorage.getItem('alcy:always-open-sidebar-item-in-new-tab')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Aplicar' })).toBeDisabled())
    unmount()

    renderSettings()
    expect(screen.getByRole('checkbox', { name })).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar padrões' }))
    expect(screen.getByRole('checkbox', { name })).not.toBeChecked()
    expect(window.localStorage.getItem('alcy:always-open-sidebar-item-in-new-tab')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }))
    await waitFor(() => expect(window.localStorage.getItem('alcy:always-open-sidebar-item-in-new-tab')).toBe('false'))
  })

  it('makes the preference searchable in Requests', () => {
    expect(SETTINGS_INDEX).toContainEqual(expect.objectContaining({ page: 'requests', target: 'sidebar-tabs', label: 'settings.sidebarTabsLabel' }))
  })
})
