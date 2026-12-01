import { useEffect, useMemo } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { useGroove } from '../lib/store'
import { Avatar } from './Avatar'
import { Markdown } from './Markdown'
import { relayLines } from '../lib/relay'

export interface RelayPair {
  a: string
  b: string
}

export { relayLines } from '../lib/relay'

export function RelayPill({ pair, onClose }: { pair: RelayPair; onClose: () => void }) {
  const a = useGroove((s) => s.bots.find((x) => x.profile === pair.a))
  const b = useGroove((s) => s.bots.find((x) => x.profile === pair.b))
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
  const name = (p: string) => bots.find((x) => x.profile === p)?.name ?? p
  const color = (p: string) => bots.find((x) => x.profile === p)?.color

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="relay-view">
      <div className="transcript scroll relay-scroll">
        <div className="transcript-inner">
          {!lines.length && <div className="empty-note center">No messages between {name(pair.a)} and {name(pair.b)} yet.</div>}
          {lines.map((l) => {
            const bot = bots.find((x) => x.profile === l.from)
            return (
              <div key={l.id} className="msg incoming relay-msg">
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
