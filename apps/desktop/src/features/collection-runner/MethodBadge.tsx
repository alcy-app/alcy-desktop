import { Badge } from '../../shared/ui/Badge'

const PROTOCOL_LABEL: Record<string, string> = { graphql: 'GQL', grpc: 'gRPC', websocket: 'WS' }

/** REST method or protocol tag, with the same colors as the sidebar. */
export function MethodBadge({ protocol, method }: { protocol: string | null; method: string }) {
  const protocolLabel = protocol === null ? undefined : PROTOCOL_LABEL[protocol]
  return (
    <Badge method={protocolLabel ? (protocol ?? undefined) : method || undefined} className="runner-method">
      {protocolLabel ?? (method ? method.toUpperCase() : '—')}
    </Badge>
  )
}
