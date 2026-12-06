import { completionStatus, currentCompletions, startCompletion } from '@codemirror/autocomplete'
import { defaultKeymap } from '@codemirror/commands'
import { javascript } from '@codemirror/lang-javascript'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'
import { translate } from '../../shared/i18n/translations'
import { DEFAULT_SHORTCUTS, isShortcutEventConsumed, type ShortcutBindings } from '../../shared/shortcuts/shortcuts'
import {
  automaticSuggestionsEnabled,
  completionShortcutsExtension,
  dismissSuggestions,
  showSuggestions,
} from './completion-shortcuts'
import { scriptCompletionExtension } from './script-completions'

function scriptEditor(doc: string, bindings: ShortcutBindings = DEFAULT_SHORTCUTS) {
  return new EditorView({
    state: EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [
        completionShortcutsExtension(() => bindings),
        keymap.of(defaultKeymap),
        javascript(),
        scriptCompletionExtension('pre', () => (key) => translate('en', key)),
      ],
    }),
  })
}

async function openSuggestions(view: EditorView) {
  startCompletion(view)
  await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
  // CodeMirror ignores acceptance immediately after the list opens (interactionDelay).
  await new Promise((resolve) => setTimeout(resolve, 100))
}

const press = (view: EditorView, key: string, init: KeyboardEventInit = {}) =>
  runScopeHandlers(view, new KeyboardEvent('keydown', { key, ...init }), 'editor')

describe('autocomplete shortcuts', () => {
  it('Tab accepts the selected suggestion', async () => {
    const view = scriptEditor('al.envi')
    await openSuggestions(view)

    expect(press(view, 'Tab')).toBe(true)
    expect(view.state.doc.toString()).toBe('al.environment')
    view.destroy()
  })

  it('Enter accepts the selected suggestion', async () => {
    const view = scriptEditor('al.envi')
    await openSuggestions(view)

    expect(press(view, 'Enter')).toBe(true)
    expect(view.state.doc.toString()).toBe('al.environment')
    view.destroy()
  })

  it('opens module suggestions after accepting require', async () => {
    const view = scriptEditor('al.requi')
    try {
      await openSuggestions(view)
      expect(press(view, 'Tab')).toBe(true)
      expect(view.state.doc.toString()).toBe("al.require('')")
      await vi.waitFor(() => {
        expect(currentCompletions(view.state)).toContainEqual(expect.objectContaining({ label: 'uuid', detail: 'bundled' }))
      })
    } finally {
      view.destroy()
    }
  })

  it('Enter breaks the line with no open suggestion list', () => {
    const view = scriptEditor('al.envi')

    press(view, 'Enter')
    expect(view.state.doc.toString()).toBe('al.envi\n')
    view.destroy()
  })

  it('uses the configured shortcut to accept a suggestion', async () => {
    const view = scriptEditor('al.envi', { ...DEFAULT_SHORTCUTS, acceptSuggestion: [{ ctrl: false, alt: false, shift: false, key: 'F4' }] })
    await openSuggestions(view)

    expect(press(view, 'Tab')).toBe(false)
    expect(press(view, 'F4')).toBe(true)
    expect(view.state.doc.toString()).toBe('al.environment')
    view.destroy()
  })

  it('Ctrl+Space closes the open list and pauses suggestions while typing', async () => {
    const view = scriptEditor('al.envi')
    await openSuggestions(view)

    expect(press(view, ' ', { ctrlKey: true })).toBe(true)
    expect(completionStatus(view.state)).toBeNull()
    expect(automaticSuggestionsEnabled()).toBe(false)

    view.dispatch({ changes: { from: view.state.doc.length, insert: 'r' }, userEvent: 'input.type' })
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(completionStatus(view.state)).toBeNull()

    expect(press(view, ' ', { ctrlKey: true })).toBe(true)
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe('active'))
    expect(automaticSuggestionsEnabled()).toBe(true)
    view.destroy()
  })

  it('Esc closes the list and pauses suggestions until Ctrl+Space', async () => {
    const view = scriptEditor('al.envi')
    await openSuggestions(view)

    expect(press(view, 'Escape')).toBe(true)
    expect(completionStatus(view.state)).toBeNull()
    expect(automaticSuggestionsEnabled()).toBe(false)

    press(view, ' ', { ctrlKey: true })
    expect(automaticSuggestionsEnabled()).toBe(true)
    view.destroy()
  })

  it('Esc with no open list goes on to the editor', () => {
    const view = scriptEditor('a')

    expect(press(view, 'Escape')).toBe(false)
    expect(automaticSuggestionsEnabled()).toBe(true)
    view.destroy()
  })

  it('Ctrl+Shift+Space does nothing', () => {
    const view = scriptEditor('al.envi')

    expect(press(view, ' ', { ctrlKey: true, shiftKey: true })).toBe(false)
    expect(automaticSuggestionsEnabled()).toBe(true)
    expect(completionStatus(view.state)).toBeNull()
    view.destroy()
  })

  it('an editor already mounted adopts the choice made in another on focus', async () => {
    const first = scriptEditor('al.envi')
    const second = scriptEditor('')
    const focusEffects = () =>
      second.state.facet(EditorView.focusChangeEffect).flatMap((effect) => effect(second.state, true) ?? [])

    await openSuggestions(first)
    dismissSuggestions(first)
    expect(focusEffects()).toHaveLength(1)
    second.dispatch({ effects: focusEffects() })
    expect(focusEffects()).toHaveLength(0)

    showSuggestions(second)
    expect(automaticSuggestionsEnabled()).toBe(true)
    first.destroy()
    second.destroy()
  })

  it('yields Ctrl+Enter to the send shortcut instead of inserting a line', () => {
    const view = scriptEditor('a')
    const event = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, cancelable: true })

    expect(runScopeHandlers(view, event, 'editor')).toBe(true)
    event.preventDefault()
    expect(view.state.doc.toString()).toBe('a')
    expect(isShortcutEventConsumed(event)).toBe(false)
    view.destroy()
  })

  it('yields Ctrl+G to tab grouping while an editor has focus', () => {
    const view = scriptEditor('a')
    const event = new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, cancelable: true })
    expect(runScopeHandlers(view, event, 'editor')).toBe(true)
    event.preventDefault()
    expect(isShortcutEventConsumed(event)).toBe(false)
    expect(view.state.doc.toString()).toBe('a')
    view.destroy()
  })

  it('leaves Ctrl+Enter to the editor when no global shortcut uses it', () => {
    const view = scriptEditor('a', { ...DEFAULT_SHORTCUTS, sendRequest: [{ ctrl: false, alt: false, shift: false, key: 'Enter' }] })
    const event = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, cancelable: true })

    runScopeHandlers(view, event, 'editor')
    expect(view.state.doc.toString()).toBe('a\n')
    view.destroy()
  })
})

describe('closing the suggestion list on blur', () => {
  it('keeps the list open when the window loses focus (Win+V clipboard history) and closes it when focus moves on', async () => {
    const view = scriptEditor('al.envi')
    document.body.appendChild(view.dom)
    const other = document.body.appendChild(document.createElement('button'))
    view.focus()
    await openSuggestions(view)

    // The window losing focus fires `blur` while the editor stays the active element.
    view.contentDOM.dispatchEvent(new FocusEvent('blur'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(completionStatus(view.state)).toBe('active')

    other.focus()
    await vi.waitFor(() => expect(completionStatus(view.state)).toBeNull())
    view.destroy()
    other.remove()
  })
})
