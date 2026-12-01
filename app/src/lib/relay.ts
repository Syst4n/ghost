/** The conversation between two bots, rebuilt from both bots' chats (shared by the PC and the iPhone). */
import type { Item } from '../types'
import { relayTurn } from './chat'

export interface RelayLine {
  id: string
  from: string
  text: string
  ts?: number
  /** The bot that started this exchange: A messaging B is one conversation, B messaging A another. */
  by: string
}

/** Messages exchanged between two bots, rebuilt from both bots' chats:
 *  - what `me` sent `other` (its message_agent calls),
 *  - a request from `other` and what `me` answered to it (its next replies before Owner writes again),
 *  - an answer from `other` to `me`.
 *  What `me` tells Owner after an answer is not part of their conversation.
 *  by: only the exchanges that bot started (leave it out for both directions). */
export function relayLines(a: string, b: string, chats: Record<string, { items: Item[] } | undefined>, by?: string): RelayLine[] {
  const received: RelayLine[] = []
  const mirrored: RelayLine[] = []
  for (const [me, other] of [
    [a, b],
    [b, a],
  ]) {
    const items = chats[me]?.items ?? []
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      if (it.kind === 'meta' && it.variant === 'messaged') {
        if (it.bots?.[0] === other && it.text?.trim()) mirrored.push({ id: it.id, from: me, text: it.text, ts: it.ts, by: me })
        continue
      }
      if (it.kind !== 'incoming' || it.from !== other || !it.text.trim()) continue
      if (it.relay === 'answer') {
        mirrored.push({ id: it.id, from: other, text: it.text, ts: it.ts, by: me })
      } else {
        received.push({ id: it.id, from: other, text: it.text, ts: it.ts, by: other })
        const { reply } = relayTurn(items, i)
        if (reply) received.push({ id: reply.id, from: me, text: reply.text, ts: reply.ts ?? it.ts, by: other })
      }
    }
  }
  // Hermes can add a requested reply format on the receiving side. Keep that copy and match only
  // one mirror to it so a legitimately repeated request stays in the thread.
  const key = (line: RelayLine) => JSON.stringify([line.by, line.from,
    (line.from === line.by ? line.text.replace(/\n\s*Reply needed:[\s\S]*$/i, '') : line.text).trim()])
  const candidates = new Map<string, RelayLine[]>()
  for (const line of received) {
    const k = key(line)
    const group = candidates.get(k) ?? []
    group.push(line)
    candidates.set(k, group)
  }
  const matched = new Set<string>()
  const unmatched = mirrored.filter((line) => {
    let candidate: RelayLine | undefined
    let nearest = 30 * 60 + 1
    for (const entry of candidates.get(key(line)) ?? []) {
      const gap = Math.abs((entry.ts ?? 0) - (line.ts ?? 0))
      if (matched.has(entry.id) || gap >= nearest) continue
      candidate = entry
      nearest = gap
    }
    if (!candidate) return true
    matched.add(candidate.id)
    return false
  })
  return [...received, ...unmatched].filter((l) => !by || l.by === by).sort((x, y) => (x.ts ?? 0) - (y.ts ?? 0))
}
