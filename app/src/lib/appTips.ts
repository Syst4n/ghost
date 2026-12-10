/** Owner (9 Dec 2026): "remove hover for instruction that comes from the native Chromium or the browser or Windows and
 *  leave the app's only". Elements keep their `title` in the code (it names them for screen readers too), but the
 *  moment the pointer reaches one, its title moves to `data-tip` before the browser's own tooltip can show (that
 *  waits ~0.5 s), and the app shows the text in its own tip, styled like the page rail's.
 *  One listener for the whole app; nothing runs while the pointer is still. */
const DELAY_MS = 450

export function installAppTips(): () => void {
  if (typeof document === 'undefined') return () => {}
  const tip = document.createElement('div')
  tip.className = 'app-tip'
  tip.setAttribute('role', 'tooltip')
  tip.setAttribute('aria-hidden', 'true')
  document.body.appendChild(tip)
  let shown: HTMLElement | null = null
  let timer = 0

  const hide = () => {
    window.clearTimeout(timer)
    shown = null
    tip.classList.remove('on')
  }
  const show = (el: HTMLElement) => {
    const text = el.dataset.tip
    if (!text || !el.isConnected) return
    tip.textContent = text
    tip.classList.add('on')
    const r = el.getBoundingClientRect()
    const t = tip.getBoundingClientRect()
    const below = r.bottom + 8 + t.height < window.innerHeight
    const top = below ? r.bottom + 8 : r.top - 8 - t.height
    const left = Math.min(window.innerWidth - t.width - 8, Math.max(8, r.left + r.width / 2 - t.width / 2))
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`
  }

  const over = (e: MouseEvent) => {
    const target = e.target as Element | null
    // Move every title on the way up, so a parent's title can't show either.
    let el = target?.closest?.('[title]') as HTMLElement | null
    while (el) {
      const text = el.getAttribute('title')
      el.removeAttribute('title')
      if (text && !(el instanceof SVGElement)) {
        el.dataset.tip = text
        if (!el.hasAttribute('aria-label') && !el.textContent?.trim()) el.setAttribute('aria-label', text)
      }
      el = el.parentElement?.closest('[title]') as HTMLElement | null
    }
    const owner = target?.closest?.('[data-tip]') as HTMLElement | null
    if (owner === shown) return
    hide()
    if (!owner) return
    shown = owner
    timer = window.setTimeout(() => show(owner), DELAY_MS)
  }

  document.addEventListener('mouseover', over, true)
  document.addEventListener('mousedown', hide, true)
  document.addEventListener('wheel', hide, { capture: true, passive: true })
  document.addEventListener('keydown', hide, true)
  window.addEventListener('blur', hide)
  return () => {
    hide()
    tip.remove()
    document.removeEventListener('mouseover', over, true)
    document.removeEventListener('mousedown', hide, true)
    document.removeEventListener('wheel', hide, true)
    document.removeEventListener('keydown', hide, true)
    window.removeEventListener('blur', hide)
  }
}
