import { invokeResult, type CommandResult } from './invoke-result'

export type HarSessionError = { kind: 'storage'; message: string }

/** One change of the recording kept on disk against an unexpected close. */
export type HarSessionChange = { append: unknown } | { remove: string }

/** A recording an unexpected close left behind. */
export interface InterruptedHarSession {
  entries: number
  lastRecordedAtMs: number | null
}

export interface HarSessionPage {
  /** Calls as they were written; whoever reads validates each one. */
  entries: unknown[]
  nextOffset: number | null
}

/** Sets aside a recording left by an unexpected close and describes it; `null` when there is none. */
export function openHarSession(rootPath: string): Promise<CommandResult<InterruptedHarSession | null, HarSessionError>> {
  return invokeResult('open_har_session', { input: { rootPath } })
}

export function writeHarSession(rootPath: string, changes: HarSessionChange[]): Promise<CommandResult<null, HarSessionError>> {
  return invokeResult('write_har_session', { input: { rootPath, changes } })
}

/** Ends the recording in progress: there is nothing left to restore. */
export function clearHarSession(rootPath: string): Promise<CommandResult<null, HarSessionError>> {
  return invokeResult('clear_har_session', { input: { rootPath } })
}

/** One page of the interrupted recording, starting at `offset` (0 for the first). */
export function readInterruptedHarSession(rootPath: string, offset: number): Promise<CommandResult<HarSessionPage, HarSessionError>> {
  return invokeResult('read_interrupted_har_session', { input: { rootPath, offset } })
}

/** Puts the interrupted recording back in progress, or deletes it. */
export function resolveInterruptedHarSession(rootPath: string, restore: boolean): Promise<CommandResult<null, HarSessionError>> {
  return invokeResult('resolve_interrupted_har_session', { input: { rootPath, restore } })
}
