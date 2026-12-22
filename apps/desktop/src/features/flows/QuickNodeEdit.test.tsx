import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '../../test-utils'
import { QuickNodeEdit } from './QuickNodeEdit'

describe('QuickNodeEdit', () => {
  it('stays open while an option is chosen in one of its lists', () => {
    const onChange = vi.fn()
    render(<QuickNodeEdit config={{ kind: 'if', condition: { left: 'a', operator: 'equals', right: 'b' } }} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button'))
    const editor = screen.getByRole('dialog')
    const operator = within(editor).getByRole('combobox')

    fireEvent.mouseDown(operator)
    const list = document.querySelector<HTMLElement>('.ui-select-popup')!
    const other = within(list).getAllByRole('option').find((option) => option.getAttribute('aria-selected') === 'false')!
    fireEvent.pointerDown(other)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(other)
    expect(onChange).toHaveBeenCalledOnce()

    // Escape closes the list first, then the editor.
    fireEvent.mouseDown(operator)
    fireEvent.keyDown(operator, { key: 'Escape' })
    expect(document.querySelector('.ui-select-popup')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.keyDown(operator, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
