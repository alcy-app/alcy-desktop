/**
 * Whether a `blur` comes from the app window losing focus (Win+V clipboard
 * history, Alt+Tab, another app's window) rather than from focus moving to
 * another element of the page: in that case the element stays the document's
 * active element and gets focus back when the window does.
 */
export function isWindowBlur(event: { target: EventTarget | null }): boolean {
  return event.target !== null && document.activeElement === event.target
}
