import { Component, type ReactNode } from 'react'
import { logger } from '../logging/logger'

interface ErrorBoundaryProps {
  children: ReactNode
  /** Identifies the area in the log. */
  area: string
  /** What to show in place of the area; `retry` renders it again. */
  fallback: (retry: () => void) => ReactNode
}

/** Contains an error thrown while rendering `children`. Without one, React
 * removes the whole interface and leaves an empty window. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    logger.error('interface', `${this.props.area} failed to render`, error)
  }

  private readonly retry = () => this.setState({ failed: false })

  render() {
    return this.state.failed ? this.props.fallback(this.retry) : this.props.children
  }
}
