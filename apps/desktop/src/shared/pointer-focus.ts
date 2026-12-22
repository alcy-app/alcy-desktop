/** Marks an element focused with the pointer; `index.css` turns its focus ring off. */
export const POINTER_FOCUS_ATTRIBUTE = 'data-quiet-focus'

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'Fn'])

/** Text fields keep their focus styles: they show where typing goes, however focus arrived. */
const TEXT_FIELDS =
  'textarea, [contenteditable]:not([contenteditable="false"]), ' +
  'input:not([type="button"], [type="checkbox"], [type="color"], [type="file"], [type="radio"], [type="range"], [type="reset"], [type="submit"])'

/**
 * Draws the focus ring only for the keyboard. `:focus-visible` alone is not
 * enough: WebView2 turns it on when any key, even Shift by itself, is pressed
 * while a clicked button has focus, and WebKitGTK also matches it on a click.
 *
 * Returns the function that removes the listeners.
 */
export function installPointerFocus(target: Document = document): () => void {
  let pointer = false

  const update = (element: Element | null) => {
    element?.toggleAttribute(POINTER_FOCUS_ATTRIBUTE, pointer && !element.matches(TEXT_FIELDS))
  }
  const onPointerDown = () => {
    pointer = true
    // Clicking the element that already has focus does not fire `focusin`.
    if (target.activeElement !== target.body) update(target.activeElement)
  }
  const onKeyDown = ({ key, ctrlKey, altKey, metaKey }: KeyboardEvent) => {
    // Modifiers and shortcuts do not mean the person is moving with the keyboard.
    if (MODIFIER_KEYS.has(key) || ctrlKey || altKey || metaKey) return
    pointer = false
    update(target.activeElement)
  }
  const onFocusIn = (event: FocusEvent) => {
    if (event.target instanceof Element) update(event.target)
  }
  const onFocusOut = (event: FocusEvent) => {
    if (event.target instanceof Element) event.target.removeAttribute(POINTER_FOCUS_ATTRIBUTE)
  }

  target.addEventListener('pointerdown', onPointerDown, true)
  target.addEventListener('keydown', onKeyDown, true)
  target.addEventListener('focusin', onFocusIn, true)
  target.addEventListener('focusout', onFocusOut, true)
  return () => {
    target.removeEventListener('pointerdown', onPointerDown, true)
    target.removeEventListener('keydown', onKeyDown, true)
    target.removeEventListener('focusin', onFocusIn, true)
    target.removeEventListener('focusout', onFocusOut, true)
  }
}
