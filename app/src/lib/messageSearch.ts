/**
 * Message search on the hub (KHA-102). The hub searches every bot's Bot Chat and threads in Hermes' own index and
 * sends back snippets, so nothing has to be loaded on the device first. Without a hub (demo) or when the hub can't
 * answer, the search falls back to the messages already loaded.
 */
import { useEffect, useState } from 'react'
import { hub } from './hub'
import { loadChat, loadOlderHistory, useGroove } from './store'
import { threadKey } from './threads'
import { revealWholeChat } from './chatWindow'

export type MessageHit = {
  profile: string
  sessionId: string
  role: 'user' | 'assistant'
  ts: number
  snippet: string
  threadId?: string
  threadTitle?: string
}

const DEBOUNCE_MS = 200
const MIN_LENGTH = 2

/** Hits for `term` (all bots, or one bot's when `profile` is given); `failed` once the hub can't search. */
export function useMessageSearch(open: boolean, term: string, profile?: string): { hits: MessageHit[] | null; failed: boolean } {
  const [hits, setHits] = useState<MessageHit[] | null>(null)
  const [failed, setFailed] = useState(!!hub.demo)
  useEffect(() => {
    if (!open || hub.demo || term.trim().length < MIN_LENGTH) {
      setHits(null)
      return
    }
    let current = true
    const timer = window.setTimeout(() => {
      const query = `q=${encodeURIComponent(term.trim())}${profile ? `&profile=${encodeURIComponent(profile)}` : ''}`
      hub.rest<{ hits: MessageHit[] }>(`/api/search/messages?${query}`)
        .then((d) => current && (setHits(d.hits ?? []), setFailed(false)))
        .catch(() => current && (setHits(null), setFailed(true)))
    }, DEBOUNCE_MS)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [open, term, profile])
  return { hits, failed }
}

/** The chat key a hit opens: the bot's chat, or one of its threads. */
export const hitKey = (hit: MessageHit) => (hit.threadId ? threadKey(hit.profile, hit.threadId) : hit.profile)

const SAME_MESSAGE_S = 2
const TEXT_KINDS = new Set(['user', 'assistant', 'incoming'])

function itemFor(key: string, hit: MessageHit): string | undefined {
  const items = useGroove.getState().chats[key]?.items ?? []
  return items.find((it) => TEXT_KINDS.has(it.kind) && typeof it.ts === 'number' && Math.abs(it.ts - hit.ts) < SAME_MESSAGE_S)?.id
}

function flash(itemId: string): boolean {
  const el = document.querySelector<HTMLElement>(`[data-item="${itemId}"]`)
  if (!el) return false
  el.scrollIntoView({ block: 'center' })
  el.classList.add('flash')
  setTimeout(() => el.classList.remove('flash'), 1200)
  return true
}

const frames = (n: number) => new Promise<void>((done) => {
  const step = (left: number) => (left <= 0 ? done() : requestAnimationFrame(() => step(left - 1)))
  step(n)
})

/** Opens the hit's chat or thread and scrolls to the message, loading older messages when it isn't shown yet. */
export async function openMessageHit(hit: MessageHit): Promise<void> {
  const key = hitKey(hit)
  const s = useGroove.getState()
  if (key !== hit.profile) s.set({ chatTab: { ...s.chatTab, [hit.profile]: key } })
  await s.openBot(hit.profile)
  if (key !== hit.profile) await loadChat(key)
  let id = itemFor(key, hit)
  if (!id) {
    await loadOlderHistory(key, true)
    id = itemFor(key, hit)
  }
  if (!id) return
  await frames(2)
  if (flash(id)) return
  revealWholeChat(key)
  await frames(3)
  flash(id)
}
