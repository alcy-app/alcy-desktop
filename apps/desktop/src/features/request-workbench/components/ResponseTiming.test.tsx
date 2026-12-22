import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '../../../test-utils'
import { httpStatusText } from '../http-status'
import { formatDuration } from '../response-summary'
import { ResponseTiming } from './ResponseTiming'

const bar = () => document.querySelector('.rw-response-timing-bar')

describe('ResponseTiming', () => {
  it('splits the total between the first byte and the download', () => {
    render(<ResponseTiming durationMs={240} waitingMs={180} />)
    const summary = screen.getByRole('button', { name: /240 ms.*180 ms.*60 ms/ })
    expect([...bar()!.children].map((part) => (part as HTMLElement).style.flexGrow)).toEqual(['180', '60'])

    fireEvent.focus(summary)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Até o 1º byte')
    fireEvent.blur(summary)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('never draws a download longer than the total', () => {
    render(<ResponseTiming durationMs={100} waitingMs={130} />)
    expect([...bar()!.children].map((part) => (part as HTMLElement).style.flexGrow)).toEqual(['100', '0'])
  })

  it.each([
    ['the time to the first byte was not recorded', 240, null],
    ['the response took less than a millisecond', 0, 0],
  ])('shows only the total when %s', (_name, durationMs, waitingMs) => {
    render(<ResponseTiming durationMs={durationMs} waitingMs={waitingMs} />)
    expect(screen.getByText(`${durationMs} ms`)).toBeInTheDocument()
    expect(bar()).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('response summary texts', () => {
  it('names the standard status codes', () => {
    expect(httpStatusText(200)).toBe('200 OK')
    expect(httpStatusText(502)).toBe('502 Bad Gateway')
    expect(httpStatusText(799)).toBe('799')
  })

  it('changes unit as the duration grows', () => {
    expect([999, 1_240, 65_000].map(formatDuration)).toEqual(['999 ms', '1.24 s', '1m 05s'])
  })
})
