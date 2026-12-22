import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../i18n/LanguageProvider'
import { Modal } from './Modal'
import { Select } from './Select'

function MethodField({ onChange = () => {} }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState('get')
  return (
    <Select
      aria-label="Method"
      value={value}
      onChange={(event) => {
        setValue(event.target.value)
        onChange(event.target.value)
      }}
    >
      <optgroup label="Read">
        <option value="get" data-method="get">GET</option>
        <option value="head">HEAD</option>
      </optgroup>
      <optgroup label="Write">
        <option value="post">POST</option>
        <option value="trace" disabled>TRACE</option>
        <option value="acao">Ação</option>
      </optgroup>
    </Select>
  )
}

function setup(props: Parameters<typeof MethodField>[0] = {}) {
  render(<LanguageProvider><MethodField {...props} /></LanguageProvider>)
  return screen.getByLabelText('Method')
}

const press = (field: HTMLElement, ...keys: string[]) => keys.forEach((key) => fireEvent.keyDown(field, { key }))
const popup = () => within(document.querySelector<HTMLElement>('.ui-select-popup')!)
const activeOption = () => document.querySelector('.ui-select-popup [data-active]')

describe('Select', () => {
  it('replaces the system popup, keeping the native field as the value', () => {
    const onChange = vi.fn()
    const field = setup({ onChange })

    // Not cancelling the event would let the system list open on top of ours.
    expect(fireEvent.mouseDown(field)).toBe(false)
    expect(field).toHaveFocus()
    expect(popup().getByRole('option', { name: 'GET' })).toHaveAttribute('aria-selected', 'true')

    fireEvent.click(popup().getByRole('option', { name: 'POST' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('post')
    expect(field).toHaveValue('post')
    expect(document.querySelector('.ui-select-popup')).not.toBeInTheDocument()
  })

  it('still answers to a plain change event', () => {
    const field = setup()
    fireEvent.change(field, { target: { value: 'head' } })
    expect(field).toHaveValue('head')
  })

  it('keeps groups, disabled options and method colors', () => {
    const field = setup()
    fireEvent.mouseDown(field)
    expect(popup().getByRole('option', { name: 'GET' })).toHaveAttribute('data-group', 'Read')
    expect(popup().getByRole('option', { name: 'GET' })).toHaveAttribute('data-method', 'get')
    expect(popup().getByRole('option', { name: 'HEAD' })).not.toHaveAttribute('data-group')
    expect(popup().getByRole('option', { name: 'POST' })).toHaveAttribute('data-group', 'Write')

    fireEvent.click(popup().getByRole('option', { name: 'TRACE' }))
    expect(field).toHaveValue('get')
    expect(document.querySelector('.ui-select-popup')).toBeInTheDocument()
  })

  it('moves with the keyboard, skipping disabled options', () => {
    const field = setup()
    press(field, 'ArrowDown')
    expect(activeOption()).toHaveTextContent('GET')
    press(field, 'ArrowDown', 'ArrowDown', 'ArrowDown')
    expect(activeOption()).toHaveTextContent('Ação')
    expect(field.getAttribute('aria-activedescendant')).toBe(activeOption()?.id)
    press(field, 'Home')
    expect(activeOption()).toHaveTextContent('GET')
    press(field, 'End', 'Enter')
    expect(field).toHaveValue('acao')
  })

  it('filters while typing, ignoring case and accents', () => {
    const field = setup()
    press(field, 'Enter', 'a', 'c', 'a')
    expect(popup().getAllByRole('option')).toHaveLength(1)
    press(field, 'x')
    expect(popup().queryAllByRole('option')).toHaveLength(0)
    expect(popup().getByText(/Nenhum resultado|No matches/)).toBeInTheDocument()
    press(field, 'Backspace', 'Enter')
    expect(field).toHaveValue('acao')
  })

  it('closes with Escape without closing the modal behind it', () => {
    const onClose = vi.fn()
    render(
      <LanguageProvider>
        <Modal title="Settings" closeAriaLabel="Close" onClose={onClose}><MethodField /></Modal>
      </LanguageProvider>,
    )
    const field = screen.getByLabelText('Method')
    fireEvent.mouseDown(field)
    press(field, 'ArrowDown', 'Escape')
    expect(document.querySelector('.ui-select-popup')).not.toBeInTheDocument()
    expect(document.querySelector('.ui-modal-backdrop--closing')).not.toBeInTheDocument()
    expect(field).toHaveValue('get')

    press(field, 'Escape')
    expect(document.querySelector('.ui-modal-backdrop--closing')).toBeInTheDocument()
  })

  it('does not open when disabled', () => {
    render(<LanguageProvider><Select aria-label="Off" disabled><option>1</option></Select></LanguageProvider>)
    fireEvent.mouseDown(screen.getByLabelText('Off'))
    expect(document.querySelector('.ui-select-popup')).not.toBeInTheDocument()
  })
})
