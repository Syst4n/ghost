/**
 * The Ask box through the router (KHA-129). While Owner types, the box asks the router who would take it
 * (`previewRoute`, local and free, not logged) and shows that bot. On send the box goes away at once and the main
 * window, which has the hub connection and the files, sends it in one hub step (/api/team/start): route (or the bot
 * the box showed), a thread of its own with the hand-off kept on it, and the task with its files.
 * This half runs in the main window; the box's half (keys, the preview) is lib/boxShared.ts, which loads no store.
 */
import { hub } from './hub'
import { loadChat, useGroove } from './store'
import { useThreads } from './threads'
import { watchBoxAnswer } from './boxAnswer'
import { useRouter, type RouteDecision } from './teamRouter'
import { ROUTER_NAME_KEY, readLast, writeLast } from './boxShared'

import type { BoxPick, BoxRoute } from './boxShared'

interface BoxQuestion { text: string; answer: boolean; openChat: boolean; bot?: string | null; pick?: BoxPick | null }
interface Started { decision: RouteDecision & { router?: string }; thread?: { id: string }; chatKey?: string; error?: string }

let settingsLoaded = false

async function routerName(): Promise<string> {
  if (!settingsLoaded) {
    settingsLoaded = true
    await useRouter.getState().load()
  }
  const name = useRouter.getState().settings.name || 'Sauron'
  try { localStorage.setItem(ROUTER_NAME_KEY, name) } catch { /* storage off */ }
  return name
}

const shell = () => import('@tauri-apps/api/core').then(({ invoke }) => invoke)

/** A question from the box: one hub step, then open the thread (⌘Return) or stream the answer into the box. */
export async function startFromBox(question: BoxQuestion, files: File[], home: string) {
  const router = await routerName()
  const s = useGroove.getState()
  try {
    const attachments: string[] = []
    for (const file of files) attachments.push((await hub.upload('shared', file, file.name)).id)
    const last = readLast()
    const sentAt = Date.now() / 1000
    const pick = question.bot ? question.pick : undefined
    const started = await hub.rest<Started>('/api/team/start', {
      text: question.text, home, bot: question.bot ?? undefined, attachments,
      botFrom: pick?.from, reason: pick?.reason, tier: pick?.from === 'router' ? pick.tier : undefined,
      last: last?.bot, lastTier: last?.tier, lastAge: last ? (Date.now() - last.at) / 1000 : undefined,
    })
    const d = started.decision
    if (d.kind === 'answer' || !started.chatKey) {
      if (question.answer) void emitBox('quick-ask-team-answer', { router, answer: d.answer ?? '' })
      else s.say(`${router}: ${d.answer ?? ''}`)
      return
    }
    const bot = d.bot ?? home
    writeLast({ bot, tier: d.tier, at: Date.now() })
    void useThreads.getState().load()
    const key = started.chatKey
    if (question.openChat) void shell().then((invoke) => invoke('quick_ask_open_chat', { profile: key })).catch(() => {})
    if (question.answer) {
      await loadChat(key)
      watchBoxAnswer(key, { since: sentAt })
      void emitBox('quick-ask-routed', {
        chatKey: key, bot, name: d.name ?? bot, model: d.model?.model, reason: d.reason, router,
      } satisfies BoxRoute)
    }
  } catch (error) {
    const why = `${router} couldn't start that: ${(error as Error).message}`
    void shell().then((invoke) => invoke('quick_ask_reopen', { text: question.text, error: why })).catch(() => s.say(why))
  }
}

function emitBox(name: string, payload: unknown) {
  return import('@tauri-apps/api/event').then(({ emitTo }) => emitTo('quick', name, payload)).catch(() => {})
}
