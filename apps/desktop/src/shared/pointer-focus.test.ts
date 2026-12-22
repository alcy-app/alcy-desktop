import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installPointerFocus, POINTER_FOCUS_ATTRIBUTE } from './pointer-focus'

describe('installPointerFocus', () => {
  let uninstall: () => void
  let first: HTMLButtonElement
  let second: HTMLButtonElement
  let field: HTMLInputElement
  let checkbox: HTMLInputElement

  beforeEach(() => {
    document.body.innerHTML = '<button>a</button><button>b</button><input type="text"><input type="checkbox">'
    ;[first, second] = document.querySelectorAll('button')
    ;[field, checkbox] = document.querySelectorAll('input')
    uninstall = installPointerFocus()
  })

  afterEach(() => {
    uninstall()
    document.body.innerHTML = ''
  })

  const click = (element: HTMLElement, init = {}) => {
    fireEvent.pointerDown(element, init)
    element.focus()
  }

  it('hides the ring of a button clicked with Shift held', () => {
    fireEvent.keyDown(document.body, { key: 'Shift', shiftKey: true })
    click(first, { shiftKey: true })
    expect(first).toHaveAttribute(POINTER_FOCUS_ATTRIBUTE)
  })

  it.each(['Shift', 'Control', 'Alt', 'Meta'])('keeps the ring hidden when %s is pressed after a click', (key) => {
    click(first)
    fireEvent.keyDown(first, { key })
    expect(first).toHaveAttribute(POINTER_FOCUS_ATTRIBUTE)
  })

  it('keeps the ring hidden during a shortcut', () => {
    click(first)
    fireEvent.keyDown(first, { key: 'P', ctrlKey: true, shiftKey: true })
    expect(first).toHaveAttribute(POINTER_FOCUS_ATTRIBUTE)
  })

  it('shows the ring again once the keyboard moves the focus, Shift+Tab included', () => {
    click(second)
    fireEvent.keyDown(second, { key: 'Tab', shiftKey: true })
    first.focus()
    expect(first).not.toHaveAttribute(POINTER_FOCUS_ATTRIBUTE)
    expect(second).not.toHaveAttribute(POINTER_FOCUS_ATTRIBUTE)
  })

  it('hides the ring when a button focused by the keyboard is clicked', () => {
    fireEvent.keyDown(document.body, { key: 'Tab' })
    first.focus()
    expect(first).not.toHaveAttribute(POINTER_FOCUS_ATTRIBUTE)
    fireEvent.pointerDown(first)
    expect(first).toHaveAttribute(POINTER_FOCUS_ATTRIBUTE)
  })

  it('marks checkboxes but never text fields', () => {
    click(checkbox)
    expect(checkbox).toHaveAttribute(POINTER_FOCUS_ATTRIBUTE)
    click(field)
    expect(field).not.toHaveAttribute(POINTER_FOCUS_ATTRIBUTE)
    expect(checkbox).not.toHaveAttribute(POINTER_FOCUS_ATTRIBUTE)
  })
})
