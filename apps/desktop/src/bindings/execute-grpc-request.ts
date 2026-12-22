import { splitExecutionFailure, type ScriptEffectsOnFailure, type ScriptErrorOutput, type ScriptTestResult, type VariableScopeInput, type EnvironmentChange, type ScopedVariableChange } from './execute-graphql-request'
import type { EnvironmentVariableDto } from './list-environments'
import { Channel } from '@tauri-apps/api/core'
import type { ResponseBodyOutput } from './execute-graphql-request'
import { invokeResult, type CommandResult } from './invoke-result'
import type { GrpcCommandError, GrpcConnectionInput, GrpcMethodKind } from './load-grpc-schema'
import type { ScriptsSkippedDto } from './script-trust'

export interface GrpcStatusOutput {
  code: number
  /** Canonical name (`OK`, `NOT_FOUND`, …). */
  codeName: string
  message: string
}

export interface GrpcMetadataEntry {
  name: string
  value: string
}

export interface ExecuteGrpcRequestInput extends GrpcConnectionInput {
  /** Name of the active environment, for scripts that ask for it. */
  environmentName?: string
  executionId: string
  preRequestScript: string
  postResponseScript: string
  service: string
  method: string
  deadlineMs: number | null
  /** The request message, as JSON. */
  message: string
  tabId: string | null
}

export interface ExecuteGrpcRequestOutput {
  environmentChanges?: EnvironmentChange[]
  scopedChanges?: ScopedVariableChange[]
  scriptLogs?: string[]
  scriptError?: ScriptErrorOutput | null
  testResults?: ScriptTestResult[]
  /** Scripts that did not run because they are not trusted (spec 0162). */
  scriptsSkipped?: ScriptsSkippedDto
  /** Tells a gRPC result apart from the HTTP ones in a union. */
  status: GrpcStatusOutput
  durationMs: number
  sizeBytes: number
  messageCount: number
  /** The received message as JSON; a JSON array when there are several. */
  body: ResponseBodyOutput
  headers: GrpcMetadataEntry[]
  trailers: GrpcMetadataEntry[]
}

/** A call's progress, as it happens. Message JSON longer than 256 KiB
 * arrives cut (`truncated`); the final output keeps the whole body. */
export type GrpcCallEventDto =
  | { type: 'started'; kind: GrpcMethodKind }
  | { type: 'sent'; index: number; json: string; truncated: boolean; sizeBytes: number; elapsedMs: number }
  | { type: 'headers'; metadata: GrpcMetadataEntry[]; elapsedMs: number }
  | { type: 'received'; index: number; json: string; truncated: boolean; sizeBytes: number; elapsedMs: number }
  | { type: 'finished'; status: GrpcStatusOutput; trailers: GrpcMetadataEntry[]; elapsedMs: number }

/** Calls a gRPC method, reporting each event to `onEvent` as it happens; the
 * promise resolves when the call ends. Cancellable with
 * `cancel_graphql_request` and the same `executionId`. */
export type ExecuteGrpcRequestResult =
  | { ok: true; value: ExecuteGrpcRequestOutput }
  | ({ ok: false; error: GrpcCommandError } & ScriptEffectsOnFailure)

export async function executeGrpcRequest(
  input: ExecuteGrpcRequestInput,
  onEvent: (event: GrpcCallEventDto) => void = () => {},
): Promise<ExecuteGrpcRequestResult> {
  const channel = new Channel<GrpcCallEventDto>()
  channel.onmessage = onEvent
  const result = await invokeResult<ExecuteGrpcRequestOutput, unknown>('execute_grpc_request', { input, onEvent: channel })
  return result.ok ? result : { ok: false, ...splitExecutionFailure<GrpcCommandError>(result.error) }
}

/** Sends one more message on a client-streaming call in progress. */
export function sendGrpcMessage(executionId: string, message: string, environmentVariables: EnvironmentVariableDto[], variableScopes: VariableScopeInput[]): Promise<CommandResult<null, GrpcCommandError>> {
  return invokeResult('send_grpc_message', { input: { executionId, message, environmentVariables, variableScopes } })
}

/** Ends the request stream of a call in progress. */
export function closeGrpcSend(executionId: string): Promise<CommandResult<null, GrpcCommandError>> {
  return invokeResult('close_grpc_send', { executionId })
}
