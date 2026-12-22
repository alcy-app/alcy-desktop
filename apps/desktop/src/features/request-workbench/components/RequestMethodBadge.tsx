import type { HttpMethodInput } from '../../../bindings/execute-rest-request'
import { Badge } from '../../../shared/ui/Badge'
import type { RequestProtocol } from '../collection-tree'

const PROTOCOL_LABEL: Record<Exclude<RequestProtocol, 'rest'>, string> = {
  graphql: 'GQL',
  grpc: 'gRPC',
  websocket: 'WS',
}

interface RequestMethodBadgeProps {
  protocol: RequestProtocol
  method: HttpMethodInput
  className?: string
  /** Hides the badge from screen readers when the name next to it already identifies the item (e.g. tabs). */
  'aria-hidden'?: boolean
}

/** Marks a request example in the collection tree and in open tabs. */
export function ExampleBadge({ className, 'aria-hidden': ariaHidden }: Pick<RequestMethodBadgeProps, 'className' | 'aria-hidden'>) {
  return (
    <Badge tone="neutral" className={className} aria-hidden={ariaHidden}>
      e.g.
    </Badge>
  )
}

/** HTTP method (REST) or protocol tag, used in the collection tree and in open tabs. */
export function RequestMethodBadge({ protocol, method, className, 'aria-hidden': ariaHidden }: RequestMethodBadgeProps) {
  return (
    <Badge method={protocol === 'rest' ? method : protocol} className={className} aria-hidden={ariaHidden}>
      {protocol === 'rest' ? method.toUpperCase() : PROTOCOL_LABEL[protocol]}
    </Badge>
  )
}
