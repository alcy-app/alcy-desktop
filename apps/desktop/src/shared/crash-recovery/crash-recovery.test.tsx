import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render as rtlRender } from '@testing-library/react'
import { fireEvent, render, screen } from '../../test-utils'
import { LanguageProvider } from '../i18n/LanguageProvider'
import { ErrorBoundary } from './ErrorBoundary'
import { InterfaceCrashScreen } from './InterfaceCrashScreen'

function Broken({ error }: { error: Error | null }) {
  if (error) throw error
  return <p>content</p>
}

describe('ErrorBoundary', () => {
  it('replaces only the area that failed and renders it again on retry', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const area = (error: Error | null) => (
      <>
        <p>rest of the app</p>
        <ErrorBoundary area="test" fallback={(retry) => <button onClick={retry}>retry</button>}>
          <Broken error={error} />
        </ErrorBoundary>
      </>
    )
    const { rerender } = render(area(new Error('boom')))

    expect(screen.getByText('rest of the app')).toBeInTheDocument()
    rerender(area(null))
    fireEvent.click(screen.getByRole('button', { name: 'retry' }))

    expect(screen.getByText('content')).toBeInTheDocument()
    vi.restoreAllMocks()
  })
})

describe('InterfaceCrashScreen', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    window.sessionStorage.clear()
  })
  afterEach(() => vi.useRealTimers())

  // As in `main.tsx`: only the language is available, the app's providers may be what failed.
  const show = (reload: () => void) => rtlRender(<LanguageProvider><InterfaceCrashScreen reload={reload} /></LanguageProvider>)

  it('reloads once by itself and leaves the next crash to the person', () => {
    const reload = vi.fn()
    const first = show(reload)
    expect(screen.getByText('Reiniciando a interface…')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(1000))
    expect(reload).toHaveBeenCalledTimes(1)
    first.unmount()

    show(reload)
    act(() => vi.advanceTimersByTime(5000))
    expect(reload).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Fechar' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Recarregar interface' }))
    expect(reload).toHaveBeenCalledTimes(2)
  })
})
