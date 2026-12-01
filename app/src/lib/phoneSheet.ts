import { useEffect, useRef } from 'react'

/**
 * Drag a card down from anywhere on it to close it (touch, pen or mouse). The card follows the
 * pointer; past ~100 px or a quick flick it closes, otherwise it springs back. A drag that starts on
 * a button still works: once the pointer has clearly moved down, the click is cancelled.
 * Scrolling content wins while it is not at its top.
 */
export function usePhoneSheet(enabled: boolean, onClose: () => void) {
  const surface = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const sheet = surface.current
    if (!enabled || !sheet) return
    let drag: { id: number; x: number; y: number; time: number; claimed: boolean } | undefined
    let offset = 0
    let swallowClick = false
    const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches
    const reset = (animate = false) => {
      if (animate && offset && !reduce()) {
        sheet.animate([{ translate: `0 ${offset}px` }, { translate: '0 0' }], { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
      }
      sheet.style.removeProperty('translate')
      sheet.style.removeProperty('transition')
      offset = 0
      drag = undefined
    }
    const canStart = (target: EventTarget | null) => {
      if (!(target instanceof Element) || target.closest('input, textarea, select, [contenteditable="true"], .no-sheet-drag')) return false
      const scroll = target.closest('.sheet-content, .scroll')
      return !(scroll && scroll.scrollTop > 1)
    }
    const begin = (id: number, x: number, y: number) => {
      drag = { id, x, y, time: performance.now(), claimed: false }
    }
    /** Returns true while the drag owns the gesture. */
    const follow = (x: number, y: number): boolean => {
      if (!drag) return false
      const dx = Math.abs(x - drag.x)
      const dy = y - drag.y
      if (!drag.claimed) {
        if (dy < -6 || (dx > 12 && dx >= dy)) { drag = undefined; return false }
        if (dy < 10 || dy < dx * 1.4) return false
        drag.claimed = true
        swallowClick = true
        window.getSelection()?.removeAllRanges()
      }
      // A little resistance makes the card feel attached to the finger rather than loose.
      offset = Math.max(0, dy - 10) * 0.92
      sheet.style.transition = 'none'
      sheet.style.translate = `0 ${offset}px`
      return true
    }
    // Mouse and pen use pointer events; touch uses touch events so it can hold off native scrolling.
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || !event.isPrimary || event.button !== 0 || !canStart(event.target)) return
      begin(event.pointerId, event.clientX, event.clientY)
    }
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || !drag || event.pointerId !== drag.id) return
      if (follow(event.clientX, event.clientY)) {
        event.preventDefault()
        try { sheet.setPointerCapture(event.pointerId) } catch { /* pointer already gone */ }
      }
    }
    const touchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1 || !canStart(event.target)) return void (drag = undefined)
      const t = event.touches[0]!
      begin(t.identifier, t.clientX, t.clientY)
    }
    const touchMove = (event: TouchEvent) => {
      const t = event.touches[0]
      if (!drag || event.touches.length !== 1 || t?.identifier !== drag.id) return
      if (follow(t.clientX, t.clientY) && event.cancelable) event.preventDefault()
    }
    const touchEnd = () => finish()
    const cancel = () => {
      reset(true)
      swallowClick = false
    }
    const pointerCancel = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') cancel()
    }
    const up = (event: PointerEvent) => {
      if (event.pointerType === 'touch' || !drag || event.pointerId !== drag.id) return
      finish()
    }
    const finish = () => {
      if (!drag) return
      const fast = offset > 30 && offset / Math.max(1, performance.now() - drag.time) > 0.6
      if (drag.claimed && (offset > 100 || fast)) {
        drag = undefined
        close.current()
      } else reset(true)
      window.setTimeout(() => { swallowClick = false }, 0)
    }
    const click = (event: MouseEvent) => {
      if (!swallowClick) return
      event.preventDefault()
      event.stopPropagation()
      swallowClick = false
    }
    sheet.addEventListener('pointerdown', down)
    sheet.addEventListener('pointermove', move)
    sheet.addEventListener('pointerup', up)
    sheet.addEventListener('pointercancel', pointerCancel)
    sheet.addEventListener('click', click, true)
    sheet.addEventListener('touchstart', touchStart, { passive: true })
    sheet.addEventListener('touchmove', touchMove, { passive: false })
    sheet.addEventListener('touchend', touchEnd)
    sheet.addEventListener('touchcancel', cancel)
    return () => {
      sheet.removeEventListener('touchstart', touchStart)
      sheet.removeEventListener('touchend', touchEnd)
      sheet.removeEventListener('touchcancel', cancel)
      sheet.removeEventListener('pointerdown', down)
      sheet.removeEventListener('pointermove', move)
      sheet.removeEventListener('pointerup', up)
      sheet.removeEventListener('pointercancel', pointerCancel)
      sheet.removeEventListener('click', click, true)
      sheet.removeEventListener('touchmove', touchMove)
      reset()
    }
  }, [enabled])
  return surface
}
