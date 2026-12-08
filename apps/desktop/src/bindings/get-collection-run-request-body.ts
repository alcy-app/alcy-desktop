import { invoke } from '@tauri-apps/api/core'

/** Body a request of a run sent: templates resolved, secrets masked. */
export interface CollectionRunRequestBodyDto {
  /** At most 256 KB; see `truncated`. */
  body: string
  sizeBytes: number
  truncated: boolean
}

/** Sent body kept from the latest run, fetched on demand. `null` when it
 * does not exist (older run, body not kept or request without a body). */
export function getCollectionRunRequestBody(
  runId: string,
  iteration: number,
  position: number,
): Promise<CollectionRunRequestBodyDto | null> {
  return invoke<CollectionRunRequestBodyDto | null>('get_collection_run_request_body', {
    input: { runId, iteration, position },
  })
}
