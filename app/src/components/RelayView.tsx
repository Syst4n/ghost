import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { useGroove } from '../lib/store'
import { Avatar } from './Avatar'
import { Markdown } from './Markdown'
import { relayLines } from '../lib/relay'
import { agentBot, findBot } from '../lib/agents'
import { AHEAD_SCREENS, initialHidden, rowsForScreens } from '../lib/chatWindow'
import { followsBottom } from '../lib/followBottom'

export interface RelayPair {
  a: string
  b: string
}

export { relayLines } from '../lib/relay'

export function RelayPill({ pair, onClose }: { pair: RelayPair; onClose: () => void }) {
  const a = useGroove((s) => s.bots.find((x) => x.profile === pair.a))
  const b = useGroove((s) => s.bots.find((x) => x.profile === pair.b)) ?? agentBot(pair.b)
  if (!a || !b) return null
  return (
    <button className="head-pill relay-pill" onClick={onClose} aria-pressed="true" aria-label={`Close ${a.name} and ${b.name}’s conversation`}>
      <Avatar bot={a} size={20} />
      <span>{a.name}</span>
      <ArrowLeftRight size={13} className="relay-arrows" />
      <Avatar bot={b} size={20} />
      <span>{b.name}</span>
    </button>
  )
}

export function RelayView({ pair, onClose }: { pair: RelayPair; onClose: () => void }) {
  const chats = useGroove((s) => s.chats)
  const bots = useGroove((s) => s.bots)
  const lines = useMemo(() => relayLines(pair.a, pair.b, chats), [pair, chats])
  const name = (p: string) => findBot(bots, p)?.name ?? p
  const color = (p: string) => findBot(bots, p)?.color

  // Opens at the newest message like a bot chat; older ones are added as the reader scrolls up (lib/chatWindow).
  const scroller = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const lastTop = useRef(0)
  const [hidden, setHidden] = useState<number | null>(null)
  const start = Math.min(hidden ?? initialHidden(lines.length), lines.length)
  const rendered = start ? lines.slice(start) : lines
  const anchor = useRef<{ el: Element; top: number } | null>(null)
  const toBottom = useCallback(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight - el.clientHeight
  }, [])
  useLayoutEffect(() => {
    stick.current = true
    anchor.current = null
    setHidden(null)
  }, [pair.a, pair.b])
  useLayoutEffect(() => {
    if (stick.current) toBottom()
  }, [lines, toBottom])
  useEffect(() => {
    if (hidden === null && lines.length) setHidden(start)
  }, [hidden, lines.length, start])
  const loadOlder = useCallback(() => {
    const el = scroller.current
    const body = inner.current
    if (!el || !body || !start || anchor.current || hidden === null || !el.clientHeight) return
    if (el.scrollTop > AHEAD_SCREENS * el.clientHeight) return
    const first = body.firstElementChild
    if (first) anchor.current = { el: first, top: first.getBoundingClientRect().top }
    setHidden(Math.max(0, start - rowsForScreens(rendered.length, body.scrollHeight, el.clientHeight)))
  }, [start, hidden, rendered.length])
  // Older rows went in above: keep the row the reader was looking at where it was, then check again.
  useLayoutEffect(() => {
    const el = scroller.current
    const held = anchor.current
    anchor.current = null
    if (el && held && !stick.current) {
      const moved = held.el.getBoundingClientRect().top - held.top
      if (Math.abs(moved) > 0.5) el.scrollTop += moved
    }
    loadOlder()
  }, [start, loadOlder])
  // Pictures and cards that finish loading must not push the newest message out of view.
  useEffect(() => {
    if (!inner.current) return
    const ro = new ResizeObserver(() => { if (stick.current) toBottom() })
    ro.observe(inner.current)
    if (scroller.current) ro.observe(scroller.current)
    return () => ro.disconnect()
  }, [toBottom])
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    stick.current = followsBottom(stick.current, lastTop.current, el.scrollTop, el.scrollHeight - el.scrollTop - el.clientHeight)
    lastTop.current = el.scrollTop
    loadOlder()
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="relay-view">
      <div className="transcript scroll relay-scroll" ref={scroller} onScroll={onScroll}>
        <div className="transcript-inner" ref={inner}>
          {!lines.length && <div className="empty-note center">No messages between {name(pair.a)} and {name(pair.b)} yet.</div>}
          {rendered.map((l) => {
            const bot = findBot(bots, l.from)
            return (
              <div key={l.id} className="msg incoming relay-msg" data-who={name(l.from)}>
                <span className="msg-avatar">{bot && <Avatar bot={bot} size={22} />}</span>
                <div className="msg-col">
                  <span className="msg-from" style={{ color: color(l.from) }}>
                    {name(l.from)}
                  </span>
                  <div className="bubble-row">
                    <div className="bubble">
                      <Markdown text={l.text} />
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
      <div className="relay-foot">
        <button className="pill-btn" onClick={onClose}>
          Close Chat
        </button>
      </div>
    </div>
  )
}
