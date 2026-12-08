/**
 * Focus rings only for people moving through the app with the keyboard (Owner, 8 Dec 2026: an outline kept showing
 * on dialogs, alerts and pages after a click).
 *
 * Chromium decides :focus-visible on its own, and inside the Windows app's WebView2 it often draws the ring after a
 * click: a dialog that focuses its first button, focus coming back to the window, or a click right after typing in
 * the message box. So the app keeps its own note of how the last move was made: Tab, Shift+Tab and the arrow keys
 * (outside a text field) mark `data-keys` on <html>; any pointer press clears it. base.css shows rings only while it
 * is set.
 */

const NAV_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'])

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

export function installFocusRing(root: HTMLElement = document.documentElement) {
  const keys = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    // Arrows inside a text field move the caret, not the focus.
    if (event.key !== 'Tab' && (!NAV_KEYS.has(event.key) || isTyping(event.target))) return
    root.dataset.keys = ''
  }
  const pointer = () => { delete root.dataset.keys }
  window.addEventListener('keydown', keys, true)
  window.addEventListener('pointerdown', pointer, true)
  return () => {
    window.removeEventListener('keydown', keys, true)
    window.removeEventListener('pointerdown', pointer, true)
  }
}

/** True while a dropdown's own list is open: Escape then closes only the list, not the dialog around it. */
export function isOpenPicker(target: EventTarget | null) {
  // The key lands on the highlighted option inside the list, or on the dropdown itself.
  const select = target instanceof Element ? target.closest('select') : null
  if (!select) return false
  try { return select.matches(':open') } catch { return false }
}
