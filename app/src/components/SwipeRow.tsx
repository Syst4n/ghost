import { useEffect, useRef, useState, type ReactNode } from 'react'
import { EyeOff, MessageCircle, Pin, PinOff } from 'lucide-react'
import { useGroove } from '../lib/store'
import type { Bot } from '../types'
import { useBotHoldMenu } from './BotHoldMenu'

const ACTIONS = 124 // width of the revealed Pin and Hide buttons
const OPEN_AT = 52 // drag past this and the actions stay open
const UNREAD_AT = 72 // drag right past this to toggle unread on release

/**
 * A roster row that can be dragged sideways on a touch screen.
 * Left: Pin and Hide appear behind the row and stay until used or dismissed.
 * Right: a pill grows from the left edge; letting go past the threshold flips read / unread.
 * The row follows the finger 1:1 and settles with a short ease-out; vertical scrolling is left alone.
 */
export function SwipeRow({ bot, children }: { bot: Bot; children: ReactNode }) {
  const [dragging, setDragging] = useState(false)
  const [open, setOpen] = useState(false)
  const start = useRef<{ x: number; y: number; base: number; axis: '' | 'x' | 'y' } | null>(null)
  const moved = useRef(false)
  const position = useRef(0)
  const root = useRef<HTMLDivElement>(null)
  const unread = useGroove((s) => !!s.unread[bot.profile])
  const hold = useBotHoldMenu(bot)
  const paint = (dx: number) => {
    position.current = dx
    const style = root.current?.style
    if (!style) return
    const pull = Math.max(0, dx)
    const reveal = Math.min(1, Math.max(0, -dx) / ACTIONS)
    style.setProperty('--swipe-pull', `${pull}px`)
    style.setProperty('--swipe-reveal', `${ACTIONS * reveal}px`)
    style.setProperty('--swipe-action-opacity', String(reveal))
    style.setProperty('--swipe-action-scale', String(0.7 + 0.3 * reveal))
    style.setProperty('--swipe-unread-opacity', String(Math.min(1, pull / 40)))
  }

  useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) {
        setOpen(false)
        paint(0)
      }
    }
    document.addEventListener('touchstart', close, { passive: true })
    document.addEventListener('pointerdown', close)
    return () => {
      document.removeEventListener('touchstart', close)
      document.removeEventListener('pointerdown', close)
    }
  }, [open])

  const onStart = (event: React.TouchEvent) => {
    const touch = event.touches[0]
    if (event.touches.length !== 1) return
    start.current = { x: touch.clientX, y: touch.clientY, base: open ? -ACTIONS : 0, axis: '' }
    moved.current = false
  }
  const onMove = (event: React.TouchEvent) => {
    const from = start.current
    if (!from || event.touches.length !== 1) return
    const touch = event.touches[0]
    const mx = touch.clientX - from.x
    const my = touch.clientY - from.y
    if (!from.axis) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return
      from.axis = Math.abs(mx) > Math.abs(my) * 1.2 ? 'x' : 'y'
      if (from.axis === 'x') setDragging(true)
    }
    if (from.axis !== 'x') return
    moved.current = true
    let next = from.base + mx
    // past the ends the row resists instead of stopping dead
    if (next < -ACTIONS) next = -ACTIONS + (next + ACTIONS) * 0.25
    if (next > 110) next = 110 + (next - 110) * 0.25
    paint(next)
  }
  const onEnd = () => {
    const from = start.current
    start.current = null
    if (!from || from.axis !== 'x') return
    setDragging(false)
    // only the click that belongs to this drag is swallowed, never a later tap
    window.setTimeout(() => (moved.current = false), 350)
    if (position.current <= -OPEN_AT) {
      setOpen(true)
      paint(-ACTIONS)
      return
    }
    if (position.current >= UNREAD_AT) {
      const state = useGroove.getState()
      state.set({ unread: { ...state.unread, [bot.profile]: !unread } })
    }
    setOpen(false)
    paint(0)
  }
  const settle = () => {
    start.current = null
    setDragging(false)
    setOpen(false)
    paint(0)
  }
  const pin = () => {
    void useGroove.getState().updateBot(bot.profile, { featured: !bot.featured })
    settle()
  }
  const hide = () => {
    const state = useGroove.getState()
    void state.updateBot(bot.profile, { hidden: true })
    state.say(`${bot.name} is hidden. Bring it back from Settings.`)
    settle()
  }

  return (
    <div ref={root} {...hold.handlers} className={`swipe${dragging ? ' dragging' : ''}${open ? ' open' : ''}`}
      onTouchStart={onStart} onTouchMove={onMove} onTouchEnd={onEnd} onTouchCancel={settle}
      onClickCapture={(event) => {
        if (!(event.target instanceof Node) || !root.current?.contains(event.target)) return
        // a drag is not a tap, and a tap on an open row only closes it
        if (hold.consumeClick() || moved.current || (open && !(event.target as Element).closest('.swipe-actions'))) {
          event.preventDefault()
          event.stopPropagation()
          moved.current = false
          if (open) settle()
        }
      }}>
      <div className="swipe-unread" aria-hidden="true">
        <MessageCircle size={17} fill="currentColor" />
      </div>
      <div className="swipe-actions" inert={!open} aria-hidden={!open}>
        <button className="swipe-btn" onClick={pin} tabIndex={open ? 0 : -1} aria-label={bot.featured ? `Unpin ${bot.name}` : `Pin ${bot.name} to the top`}>
          {bot.featured ? <PinOff size={18} /> : <Pin size={18} />}
        </button>
        <button className="swipe-btn danger" onClick={hide} tabIndex={open ? 0 : -1} aria-label={`Hide ${bot.name}`}>
          <EyeOff size={18} />
        </button>
      </div>
      <div className="swipe-front">
        {children}
      </div>
      {hold.menu}
    </div>
  )
}
