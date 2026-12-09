import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '../../test-utils'
import type { McpEventDto } from '../../bindings/mcp-server'
import type { WorkbenchAgentHost } from './agent-host'
import { McpActivityButton } from './McpActivityButton'
import { useMcpBridge } from './use-mcp-bridge'

let emit: (event: McpEventDto) => void = () => {}
const attachMcpBridge = vi.fn()
const detachMcpBridge = vi.fn()
const submitAgentToolResult = vi.fn()
const runAgentTool = vi.fn()

vi.mock('../../bindings/mcp-server', () => ({
  attachMcpBridge: (onEvent: (event: McpEventDto) => void) => attachMcpBridge(onEvent),
  detachMcpBridge: (id: number) => detachMcpBridge(id),
}))
vi.mock('../../bindings/agent-turn', () => ({
  submitAgentToolResult: (...args: unknown[]) => submitAgentToolResult(...args),
}))
vi.mock('../../bindings/system-notification', () => ({ notifyWhenUnfocused: async () => false }))
vi.mock('./agent-tools', () => ({
  runAgentTool: (...args: unknown[]) => runAgentTool(...args),
  summarizeToolCall: (name: string) => `summary of ${name}`,
  toolNeedsApproval: () => false,
}))

const status = { enabled: true, port: 47820, running: true, error: null, url: 'http://127.0.0.1:47820/mcp' }

function Harness() {
  const bridge = useMcpBridge({ host: {} as WorkbenchAgentHost, defaultRequestName: 'New request', enabled: true })
  if (!bridge.status?.running) return null
  return (
    <McpActivityButton
      calls={bridge.calls}
      pendingApprovals={bridge.pendingApprovals}
      url={bridge.status.url}
      approvalMode={bridge.approvalMode}
      onApprovalModeChange={bridge.setApprovalMode}
      onApprove={bridge.approve}
      onDecline={bridge.decline}
      onRevert={bridge.revert}
      onClearFinished={bridge.clearFinished}
    />
  )
}

function request(waitId: string, name: string, toolClass: 'read' | 'edit' | 'sideEffect'): McpEventDto {
  return { type: 'toolCallRequested', waitId, callId: `call-${waitId}`, name, input: {}, class: toolClass }
}

async function mount() {
  const view = render(<Harness />)
  await waitFor(() => expect(screen.getByRole('button', { name: /Agentes externos/ })).toBeInTheDocument())
  return view
}

beforeEach(() => {
  attachMcpBridge.mockReset().mockImplementation(async (onEvent: (event: McpEventDto) => void) => {
    emit = onEvent
    return { status, channelId: 7 }
  })
  detachMcpBridge.mockReset().mockResolvedValue({ ok: true, value: undefined })
  submitAgentToolResult.mockReset().mockResolvedValue({ ok: true, value: undefined })
  runAgentTool.mockReset().mockImplementation(async (name: string) => ({ content: `ran ${name}`, isError: false }))
})

describe('useMcpBridge', () => {
  it('runs reads at once and answers the waiting call', async () => {
    await mount()
    act(() => emit(request('mcp:1', 'list_open_tabs', 'read')))
    await waitFor(() => expect(submitAgentToolResult).toHaveBeenCalledWith('mcp:1', 'ran list_open_tabs', false))
  })

  it('waits for approval of side effects, with a badge, and reports a decline', async () => {
    await mount()
    act(() => emit(request('mcp:2', 'send_request', 'sideEffect')))
    const button = await screen.findByRole('button', { name: /1 aprovações pendentes/ })
    expect(runAgentTool).not.toHaveBeenCalled()

    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: 'Recusar' }))
    await waitFor(() => expect(submitAgentToolResult).toHaveBeenCalledWith('mcp:2', expect.stringContaining('declined'), true))
    expect(runAgentTool).not.toHaveBeenCalled()

    act(() => emit(request('mcp:3', 'send_request', 'sideEffect')))
    fireEvent.click(await screen.findByRole('button', { name: 'Aprovar' }))
    await waitFor(() => expect(submitAgentToolResult).toHaveBeenCalledWith('mcp:3', 'ran send_request', false))
  })

  it('keeps its own approval mode, apart from the chat', async () => {
    window.localStorage.setItem('alcy:agent:approval-mode', 'autoApprove')
    await mount()
    act(() => emit(request('mcp:4', 'send_request', 'sideEffect')))
    await screen.findByRole('button', { name: /1 aprovações pendentes/ })
    expect(runAgentTool).not.toHaveBeenCalled()
  })

  it('runs side effects at once under its saved auto-approval', async () => {
    window.localStorage.setItem('alcy:mcp:approval-mode', 'autoApprove')
    await mount()
    expect(screen.getByRole('button', { name: /auto-aprovação ligada/ })).toBeInTheDocument()
    act(() => emit(request('mcp:7', 'send_request', 'sideEffect')))
    await waitFor(() => expect(submitAgentToolResult).toHaveBeenCalledWith('mcp:7', 'ran send_request', false))
  })

  it('switches to auto-approval from the popup and approves what is waiting', async () => {
    await mount()
    act(() => emit(request('mcp:8', 'send_request', 'sideEffect')))
    fireEvent.click(await screen.findByRole('button', { name: /aprovações pendentes/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Modo de aprovação' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Auto-aprovação/ }))
    await waitFor(() => expect(submitAgentToolResult).toHaveBeenCalledWith('mcp:8', 'ran send_request', false))
    expect(window.localStorage.getItem('alcy:mcp:approval-mode')).toBe('autoApprove')
    expect(window.localStorage.getItem('alcy:agent:approval-mode')).toBeNull()
  })

  it('closes the popup on a click outside it', async () => {
    await mount()
    fireEvent.click(screen.getByRole('button', { name: /Agentes externos/ }))
    fireEvent.pointerDown(screen.getByRole('dialog', { name: 'Agentes externos' }))
    expect(screen.getByRole('dialog', { name: 'Agentes externos' })).toBeInTheDocument()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog', { name: 'Agentes externos' })).not.toBeInTheDocument()
  })

  it('marks a call cancelled when the agent leaves before the answer', async () => {
    await mount()
    act(() => emit(request('mcp:5', 'save_request', 'sideEffect')))
    fireEvent.click(await screen.findByRole('button', { name: /aprovações pendentes/ }))
    act(() => emit({ type: 'toolCallCancelled', waitId: 'mcp:5' }))
    expect(await screen.findByText('cancelado')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Aprovar' })).not.toBeInTheDocument()
    expect(submitAgentToolResult).not.toHaveBeenCalled()
    expect(runAgentTool).not.toHaveBeenCalled()
  })

  it('answers pending approvals and detaches its channel when the workspace closes', async () => {
    const view = await mount()
    act(() => emit(request('mcp:6', 'send_request', 'sideEffect')))
    await screen.findByRole('button', { name: /aprovações pendentes/ })
    view.unmount()
    expect(submitAgentToolResult).toHaveBeenCalledWith('mcp:6', expect.stringContaining('workspace was closed'), true)
    expect(detachMcpBridge).toHaveBeenCalledWith(7)
    expect(runAgentTool).not.toHaveBeenCalled()
  })

  it('follows status changes pushed by the server', async () => {
    await mount()
    act(() => emit({ type: 'statusChanged', status: { ...status, running: false, enabled: false } }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /Agentes externos/ })).not.toBeInTheDocument())
  })
})
