import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '../../test-utils'
import type { McpServerStatusDto } from '../../bindings/mcp-server'
import { McpServerSection } from './McpServerSection'
import { SettingsPage } from './SettingsPage'
import { MASKED_TOKEN, claudeCodeCommand, codexConfiguration, genericConfiguration } from './mcp-server-config'

const getMcpServerStatus = vi.fn()
const saveMcpServerSettings = vi.fn()
const getMcpServerConnection = vi.fn()
const regenerateMcpServerToken = vi.fn()

vi.mock('../../bindings/mcp-server', () => ({
  getMcpServerStatus: () => getMcpServerStatus(),
  saveMcpServerSettings: (...args: unknown[]) => saveMcpServerSettings(...args),
  getMcpServerConnection: () => getMcpServerConnection(),
  regenerateMcpServerToken: () => regenerateMcpServerToken(),
}))

const URL = 'http://127.0.0.1:47820/mcp'
let current: McpServerStatusDto

beforeEach(() => {
  current = { enabled: false, port: 47820, running: false, error: null, url: URL }
  getMcpServerStatus.mockReset().mockImplementation(async () => ({ ok: true, value: current }))
  saveMcpServerSettings.mockReset().mockImplementation(async ({ enabled, port }: { enabled: boolean; port: number }) => {
    current = { enabled, port, running: enabled, error: null, url: `http://127.0.0.1:${port}/mcp` }
    return { ok: true, value: current }
  })
  getMcpServerConnection.mockReset().mockImplementation(async () => ({ ok: true, value: { url: current.url, token: 'abc123' } }))
  regenerateMcpServerToken.mockReset().mockImplementation(async () => ({ ok: true, value: current }))
})

function renderSection() {
  return render(<SettingsPage page="agent" active id="mcp-test"><McpServerSection /></SettingsPage>)
}

describe('McpServerSection', () => {
  it('turns the server on with Apply and shows where it listens', async () => {
    renderSection()
    const toggle = await screen.findByRole('switch', { name: 'Ativar servidor MCP local' })
    await waitFor(() => expect(toggle).not.toBeDisabled())
    expect(screen.getByText('Desligado')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copiar comando do Claude Code' })).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Não aplicado')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }))

    await waitFor(() => expect(saveMcpServerSettings).toHaveBeenCalledWith({ enabled: true, port: 47820 }))
    expect(await screen.findByText(URL)).toBeInTheDocument()
    expect(screen.getByText('Ativo')).toBeInTheDocument()
  })

  it('refuses privileged ports before saving', async () => {
    renderSection()
    fireEvent.click(await screen.findByText('Avançado'))
    const port = screen.getByRole('textbox', { name: 'Porta' })
    fireEvent.change(port, { target: { value: '80' } })
    expect(screen.getByRole('alert')).toHaveTextContent('1024')
    expect(saveMcpServerSettings).not.toHaveBeenCalled()
  })

  it('previews the command with a masked token and copies the real one only when asked', async () => {
    current = { ...current, enabled: true, running: true }
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    renderSection()
    expect(await screen.findByText(claudeCodeCommand(URL, MASKED_TOKEN))).toBeInTheDocument()
    expect(getMcpServerConnection).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Copiar comando do Claude Code' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(claudeCodeCommand(URL, 'abc123')))
    expect(screen.getByText('Copiado')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('radio', { name: 'Codex' }))
    expect(screen.getByText((_, element) => element?.tagName === 'CODE' && element.textContent === codexConfiguration(URL, MASKED_TOKEN))).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Copiar configuração do Codex' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(codexConfiguration(URL, 'abc123')))

    fireEvent.click(screen.getByRole('radio', { name: 'Outro cliente' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copiar configuração JSON' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(genericConfiguration(URL, 'abc123')))
    expect(screen.queryByText(/abc123/)).not.toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('asks before replacing the token', async () => {
    current = { ...current, enabled: true, running: true }
    renderSection()
    fireEvent.click(await screen.findByRole('button', { name: 'Gerar novo token' }))
    expect(regenerateMcpServerToken).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(regenerateMcpServerToken).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Gerar novo token' }))
    const confirm = screen.getByRole('group', { name: 'Gerar novo token' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Gerar novo token' }))
    await waitFor(() => expect(regenerateMcpServerToken).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/Novo token gerado/)).toBeInTheDocument()
  })

  it('shows why an enabled server did not start', async () => {
    current = { ...current, enabled: true, running: false, error: 'address in use' }
    renderSection()
    expect(await screen.findByText(/address in use/)).toBeInTheDocument()
    expect(screen.getByText('Não iniciou')).toBeInTheDocument()
  })
})

describe('MCP client configuration', () => {
  it('builds the Claude Code command and the Codex entry', () => {
    expect(claudeCodeCommand(URL, 't0k')).toBe(`claude mcp add --transport http --scope user alcy ${URL} --header "Authorization: Bearer t0k"`)
    expect(JSON.parse(genericConfiguration(URL, 't0k'))).toEqual({ mcpServers: { alcy: { type: 'http', url: URL, headers: { Authorization: 'Bearer t0k' } } } })
    expect(codexConfiguration(URL, 't0k')).toBe(`[mcp_servers.alcy]\nurl = "${URL}"\nhttp_headers = { "Authorization" = "Bearer t0k" }\ntool_timeout_sec = 600\n`)
  })
})
