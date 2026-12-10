import { useEffect, useState } from 'react'
import { isMacDesktop, isTauri } from '../lib/hub'

async function win() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  return getCurrentWindow()
}

/** Height of the strip at the window's top that moves the window, the same as the −□× buttons. */
const TOP_BAND = 46
const NOT_DRAG = 'button, a, input, textarea, select, label, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], '
  + '[role="switch"], [role="option"], [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"]), .no-drag, '
  + '.transcript, .markdown, .menu, .dialog, .scrim, .menu-scrim, [class*="backdrop"], [data-tauri-drag-region="false"]'

/** Owner (9 Dec 2026): "dragging the app from the top is not grabbing the app". Tauri's drag regions only answer a
 *  press on the region element itself, so a press on a title, a spacer or a page without a header did nothing.
 *  Any press in the top strip that isn't on a control now moves the window; a double press maximizes, as Windows does.
 *  Presses Tauri already took (its own regions) never reach this listener. */
function dragFromTopBand() {
  const down = (e: MouseEvent) => {
    if (e.button !== 0 || e.clientY > TOP_BAND || e.defaultPrevented) return
    const target = e.target as Element | null
    if (!target || target.closest(NOT_DRAG)) return
    e.preventDefault()
    void win().then((w) => (e.detail === 2 ? w.toggleMaximize() : w.startDragging())).catch(() => {})
  }
  document.addEventListener('mousedown', down)
  return () => document.removeEventListener('mousedown', down)
}

/** Minimize / maximize / close for the frameless desktop window. Renders nothing in a browser. */
export function WindowControls() {
  const [desktop, setDesktop] = useState(false)
  const [max, setMax] = useState(false)
  useEffect(() => {
    if (!isTauri() || isMacDesktop()) return // the Mac window has its own buttons
    let disposed = false
    let off: (() => void) | undefined
    void (async () => {
      const { invoke } = await import('@tauri-apps/api/core')
      if (!await invoke<boolean>('desktop_updates_supported') || disposed) return
      setDesktop(true)
      const w = await win()
      setMax(await w.isMaximized())
      const unsub = await w.onResized(async () => setMax(await w.isMaximized()))
      if (disposed) unsub()
      else off = unsub
    })().catch(() => {})
    return () => { disposed = true; off?.() }
  }, [])
  useEffect(() => (desktop ? dragFromTopBand() : undefined), [desktop])
  if (!desktop) return null
  return (
    <div className="win-controls no-drag">
      <span className="win-sep" />
      <button onClick={() => void win().then((w) => w.minimize())} aria-label="Minimize">
        <svg width="12" height="12" viewBox="0 0 12 12"><path d="M1.5 6h9" stroke="currentColor" strokeWidth="1" fill="none" /></svg>
      </button>
      <button onClick={() => void win().then((w) => w.toggleMaximize())} aria-label={max ? 'Restore' : 'Maximize'}>
        {max ? (
          <svg width="12" height="12" viewBox="0 0 12 12"><path d="M3.5 3.5V1.5h7v7h-2M1.5 3.5h7v7h-7z" stroke="currentColor" strokeWidth="1" fill="none" /></svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 12 12"><rect x="1.5" y="1.5" width="9" height="9" rx="1" stroke="currentColor" strokeWidth="1" fill="none" /></svg>
        )}
      </button>
      <button className="close" onClick={() => void win().then((w) => w.close())} aria-label="Close">
        <svg width="12" height="12" viewBox="0 0 12 12"><path d="M1.5 1.5l9 9M10.5 1.5l-9 9" stroke="currentColor" strokeWidth="1" fill="none" /></svg>
      </button>
    </div>
  )
}
