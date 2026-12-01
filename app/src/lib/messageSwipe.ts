import { useEffect, useRef, type PointerEvent } from 'react'
import { phoneHaptic } from './nativeActions'

/**
 * Phone message gestures:
 *  - drag right past 60 px: reply (the bubble springs back on release)
 *  - drag left: the times slide in while the finger is down, then everything springs back
 *  - press and hold anywhere on the message: the action card (no text selection)
 * Nothing stays offset after the finger lifts, so a message can never get stuck half-swiped.
 */
export function useMessageSwipe(phone: boolean, reply: () => void, menu: () => void) {
  const row = useRef<HTMLDivElement>(null)
  const start = useRef<{ id: number; x: number; y: number; dx: number; active: boolean } | undefined>(undefined)
  const timer = useRef<number | undefined>(undefined)
  const ignoreClick = useRef(false)
  const clearHold = () => window.clearTimeout(timer.current)

  useEffect(() => () => clearHold(), [])

  const reset = () => {
    row.current?.removeAttribute('data-dragging')
    row.current?.removeAttribute('data-message-direction')
    row.current?.style.removeProperty('--message-pull')
    const transcript = row.current?.closest<HTMLElement>('.transcript')
    transcript?.removeAttribute('data-show-times')
    transcript?.style.removeProperty('--times-offset')
  }

  const finish = (cancelled = false) => {
    clearHold()
    const drag = start.current
    start.current = undefined
    reset()
    if (!drag?.active || cancelled) return
    if (drag.dx >= 60) {
      phoneHaptic()
      reply()
    }
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    ignoreClick.current = false
    if (!phone || event.pointerType !== 'touch' || !event.isPrimary ||
        (event.target as Element).closest('button, a, input, video, audio, .select-text')) return
    start.current = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, active: false }
    timer.current = window.setTimeout(() => {
      start.current = undefined
      ignoreClick.current = true
      reset()
      window.getSelection()?.removeAllRanges()
      phoneHaptic('hold')
      menu()
    }, 420)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = start.current
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = Math.abs(event.clientY - drag.y)
    if (!drag.active) {
      if (Math.max(Math.abs(dx), dy) < 9) return
      clearHold()
      if (dy >= Math.abs(dx) / 1.25) return finish(true)
      drag.active = true
      ignoreClick.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
      row.current?.setAttribute('data-dragging', '')
    }
    drag.dx = dx
    row.current?.setAttribute('data-message-direction', dx < 0 ? 'left' : 'right')
    // Resistance past the action point, like a native list.
    const pull = dx > 0 ? Math.min(70, dx * 0.7) : Math.max(-86, dx * 0.8)
    row.current?.style.setProperty('--message-pull', `${pull}px`)
    const transcript = row.current?.closest<HTMLElement>('.transcript')
    transcript?.toggleAttribute('data-show-times', dx < -10)
    transcript?.style.setProperty('--times-offset', `${Math.max(-86, Math.min(0, dx * 0.8))}px`)
  }

  return {
    row,
    gestures: {
      onPointerDown, onPointerMove,
      onPointerUp: () => finish(),
      onPointerCancel: () => finish(true),
      onLostPointerCapture: () => finish(true),
      onContextMenu: (event: React.MouseEvent<HTMLDivElement>) => {
        // Right-click (desktop) and the long-press browser menu (phone) both open the message actions, so
        // every message - text, a photo, a file or a card - can be replied to, copied or deleted (Owner, 29 Nov 2026).
        if ((event.target as Element).closest('a, input, textarea, .select-text')) return
        if (window.getSelection()?.toString()) return  // keep the native menu when text is selected, to copy it
        event.preventDefault()
        if (!ignoreClick.current) {
          finish(true)
          ignoreClick.current = true
          menu()
        }
      },
      onClickCapture: (event: React.MouseEvent) => {
        if (ignoreClick.current) {
          event.preventDefault()
          event.stopPropagation()
          ignoreClick.current = false
        }
      },
    },
  }
}
