/** Where a press moves the frameless desktop window (components/WindowControls.tsx).
 *
 * Never CSS `app-region: drag`: on Windows, WebView2 lays native windows over the page for it, one for every gap
 * between the buttons in a drag area. With the page column that was about 60, and Windows put them in order again up
 * to 2,000 times a second whenever the layout moved. The window's own thread hung for 5 seconds at a time and showed
 * "Not Responding", while the page itself stayed fast (measured in the real app, 31 Dec 2026). */

/** Height of the strip at the window's top that moves the window, the same as the −□× buttons. */
export const TOP_BAND = 46
const NOT_DRAG = 'button, a, input, textarea, select, label, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], '
  + '[role="switch"], [role="option"], [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"]), .no-drag, '
  + '.transcript, .markdown, .menu, .dialog, .scrim, .menu-scrim, [class*="backdrop"], [data-tauri-drag-region="false"]'

/** Whether a press on `target`, `y` pixels from the window's top, moves the window: the top strip and every `.drag`
 *  area, except on a control or on text. */
export function windowDragAt(target: Pick<Element, 'closest'> | null, y: number): boolean {
  if (!target || target.closest(NOT_DRAG)) return false
  return y <= TOP_BAND || Boolean(target.closest('.drag'))
}
