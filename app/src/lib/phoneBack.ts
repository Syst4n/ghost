import { useLayoutEffect, useRef } from 'react'

const dismissals: (() => void)[] = []
const historyListeners = new Set<() => void>()
const BACK_ENTRY = 'groovePhoneBack'

/** Give the most recently opened overlay first refusal on a phone back gesture. */
export function usePhoneBackDismiss(open: boolean, dismiss: () => void) {
  const latest = useRef(dismiss)
  useLayoutEffect(() => { latest.current = dismiss }, [dismiss])
  useLayoutEffect(() => {
    if (!open) return
    const entry = () => latest.current()
    dismissals.push(entry)
    historyListeners.forEach((listener) => listener())
    return () => {
      const index = dismissals.indexOf(entry)
      if (index !== -1) dismissals.splice(index, 1)
      historyListeners.forEach((listener) => listener())
    }
  }, [open])
}

function hasHorizontalScroll(target: EventTarget | null) {
  for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
    if (node.scrollWidth > node.clientWidth && /^(auto|scroll)$/.test(getComputedStyle(node).overflowX)) return true
  }
  return false
}

/** An interactive back step: the screen follows the finger and the gesture decides at release. */
export interface BackDrag {
  /** True when the current back step is a screen that can follow the finger (chat → roster). */
  available: () => boolean
  move: (dx: number) => void
  /** velocity in px/ms at release, so the screen finishes at the finger's speed */
  commit: (velocity: number) => void
  cancel: (velocity: number) => void
  /** A back or forward step the platform already animated (WebKit's own swipe): apply it without a second slide. */
  instant?: () => void
  /** The platform swiped forward onto the chat entry: show that chat again. */
  forward?: () => void
  /** iPhone app: turn WebKit's own edge swipe on while the chat is the only thing to go back from. */
  nativeGesture?: (enabled: boolean) => void
}

export function installPhoneBack(canNavigate: () => boolean, navigate: () => void, subscribe: (sync: () => void) => () => void, drag: BackDrag, browserHistory: boolean) {
  let start: { id: number; x: number; y: number; claimed: boolean } | undefined
  let edge: { id: number; x: number; y: number; claimed: boolean; lastX: number; lastT: number; v: number } | undefined
  let ownsEntry = history.state?.[BACK_ENTRY] === true
  let removingEntry = false
  let disposed = false

  const hasBackStep = () => dismissals.length > 0 || canNavigate()
  const stepBack = () => {
    const dismiss = dismissals.at(-1)
    if (dismiss) dismiss()
    else if (canNavigate()) navigate()
  }

  // Some iOS swipes are handled by the browser before the page receives touch events.
  // Keep one same-URL entry while there's an in-app screen or overlay to go back from.
  let nativeOn: boolean | undefined
  const syncNative = () => {
    if (!drag.nativeGesture || disposed) return
    const on = ownsEntry && !dismissals.length && drag.available()
    if (on !== nativeOn) drag.nativeGesture((nativeOn = on))
  }
  const syncHistory = () => {
    queueMicrotask(syncNative)
    if (!browserHistory || disposed || removingEntry) return
    if (hasBackStep() && !ownsEntry) {
      history.pushState({ ...history.state, [BACK_ENTRY]: true }, '')
      ownsEntry = true
    } else if (!hasBackStep() && ownsEntry) {
      removingEntry = true
      history.back()
    }
  }
  const onPopState = (event: PopStateEvent) => {
    clear()
    cancelEdge()
    const wentBack = ownsEntry && event.state?.[BACK_ENTRY] !== true
    ownsEntry = event.state?.[BACK_ENTRY] === true
    const removing = removingEntry
    removingEntry = false
    if (!removing && (wentBack || (ownsEntry && !hasBackStep()))) drag.instant?.()
    if (wentBack && !removing) stepBack()
    else if (!removing && ownsEntry && !hasBackStep()) drag.forward?.()
    // Allow a local overlay dismissal or a store transition to commit first.
    queueMicrotask(syncHistory)
  }

  const clear = () => {
    start = undefined
    document.removeEventListener('touchmove', move)
  }

  function move(event: TouchEvent) {
    const first = event.touches[0]
    if (!start || event.touches.length !== 1 || first.identifier !== start.id) {
      clear()
      return
    }
    const dx = first.clientX - start.x
    const dy = Math.abs(first.clientY - start.y)
    if (!start.claimed) {
      if (dx < -10 || (dy > 12 && dy >= dx)) {
        clear()
        return
      }
      if (dx < 13 || dx < dy * 1.5) return
      if (!event.cancelable) {
        clear()
        return
      }
      start.claimed = true
    }
    if (event.cancelable) event.preventDefault()
  }

  const begin = (event: TouchEvent) => {
    clear()
    const touch = event.touches[0]
    const target = event.target instanceof Element ? event.target : null
    if (event.touches.length !== 1 || target?.closest('.phone-back-edge') || (!dismissals.length && drag.available()) ||
      touch.clientX > 24 || (window.visualViewport?.scale ?? 1) > 1.02 ||
      !hasBackStep() || hasHorizontalScroll(event.target)) return
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return
    start = { id: touch.identifier, x: touch.clientX, y: touch.clientY, claimed: false }
    document.addEventListener('touchmove', move, { passive: false })
  }

  const end = (event: TouchEvent) => {
    const gesture = start
    clear()
    if (!gesture?.claimed) return
    const touch = Array.from(event.changedTouches).find((point) => point.identifier === gesture.id)
    const dx = touch ? touch.clientX - gesture.x : 0
    if (!touch || dx < 72 || Math.abs(touch.clientY - gesture.y) > dx * 0.6) return
    stepBack()
  }

  function cancelEdge(event?: PointerEvent) {
    if (!edge || (event && event.pointerId !== edge.id)) return
    const claimed = edge.claimed
    edge = undefined
    if (claimed) drag.cancel(0)
  }

  const edgeDown = (event: PointerEvent) => {
    const zone = event.target instanceof Element && event.target.closest('.phone-back-edge')
    if (!zone || !event.isPrimary || event.button !== 0 || dismissals.length || !drag.available()) return
    cancelEdge()
    edge = { id: event.pointerId, x: event.clientX, y: event.clientY, claimed: false, lastX: event.clientX, lastT: performance.now(), v: 0 }
    if (event.isTrusted) {
      try {
        zone.setPointerCapture(event.pointerId)
      } catch {
        // The document still sees the gesture if the platform has already released the pointer.
      }
    }
  }
  const edgeMove = (event: PointerEvent) => {
    if (!edge || edge.id !== event.pointerId) return
    const dx = event.clientX - edge.x
    const dy = Math.abs(event.clientY - edge.y)
    if (!edge.claimed && (dx < -10 || (dy > 12 && dy >= dx))) return cancelEdge()
    if (!edge.claimed && (dx < 10 || dx < dy * 1.25)) return
    edge.claimed = true
    const now = performance.now()
    // smoothed velocity, like UIKit's pan recognizer, so one jittery sample does not decide the release
    const sample = (event.clientX - edge.lastX) / Math.max(1, now - edge.lastT)
    edge.v = edge.v * 0.4 + sample * 0.6
    edge.lastX = event.clientX
    edge.lastT = now
    drag.move(Math.min(window.innerWidth, Math.max(0, dx)))
  }
  const edgeUp = (event: PointerEvent) => {
    if (!edge || edge.id !== event.pointerId) return
    const gesture = edge
    edge = undefined
    if (!gesture.claimed) return
    const dx = event.clientX - gesture.x
    // UIKit decides where the screen would come to rest: position plus a short projection of the velocity.
    const velocity = performance.now() - gesture.lastT < 90 ? gesture.v : 0
    const projected = dx + velocity * 180
    if (projected >= window.innerWidth * 0.5 && velocity > -0.2) drag.commit(Math.max(0, velocity))
    else drag.cancel(Math.min(0, velocity))
  }

  document.addEventListener('pointerdown', edgeDown)
  document.addEventListener('pointermove', edgeMove)
  document.addEventListener('pointerup', edgeUp)
  document.addEventListener('pointercancel', cancelEdge)
  document.addEventListener('lostpointercapture', cancelEdge)
  document.addEventListener('touchstart', begin, { passive: true })
  document.addEventListener('touchend', end, { passive: true })
  document.addEventListener('touchcancel', clear, { passive: true })
  if (browserHistory) window.addEventListener('popstate', onPopState)
  historyListeners.add(syncHistory)
  const unsubscribe = subscribe(syncHistory)
  syncHistory()
  return () => {
    disposed = true
    clear()
    cancelEdge()
    document.removeEventListener('pointerdown', edgeDown)
    document.removeEventListener('pointermove', edgeMove)
    document.removeEventListener('pointerup', edgeUp)
    document.removeEventListener('pointercancel', cancelEdge)
    document.removeEventListener('lostpointercapture', cancelEdge)
    unsubscribe()
    historyListeners.delete(syncHistory)
    window.removeEventListener('popstate', onPopState)
    if (nativeOn) drag.nativeGesture?.(false)
    document.removeEventListener('touchstart', begin)
    document.removeEventListener('touchend', end)
    document.removeEventListener('touchcancel', clear)
  }
}
