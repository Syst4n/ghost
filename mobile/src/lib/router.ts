/**
 * The team router on the iPhone (KHA-124), the phone's copy of app/src/lib/teamRouter.ts: the hub decides who takes a
 * message (hub/groove_hub/team_router.py); the phone shows it, opens the routed thread and sends the task.
 */
import { create } from 'zustand'
import type { Attachment } from '@shared/types'
import { hub } from './hub'
import { useGroove } from './store'
import { useThreads, type ThreadRoute } from './threads'
import { firstName } from './routerText'

export { atQuery, fillAt, firstName, modelLabel } from './routerText'

export interface RouteDecision {
  kind: 'bot' | 'ask' | 'answer'
  bot?: string
  name?: string
  task?: string
  tier?: 'fast' | 'deep'
  model?: { provider?: string; model?: string } | null
  reason?: string
  options?: { bot: string; name: string }[]
  answer?: string
  router?: string
}

export interface RouterSettings { enabled: boolean; name: string; topicLive: boolean; askWhenClose: boolean }

export const ROUTER_DEFAULTS: RouterSettings = { enabled: true, name: 'Sauron', topicLive: false, askWhenClose: true }

interface RouterState {
  settings: RouterSettings
  load: () => Promise<void>
  save: (patch: Partial<RouterSettings>) => Promise<void>
}

export const useRouter = create<RouterState>((set, get) => ({
  settings: ROUTER_DEFAULTS,
  load: async () => {
    if (hub.demo) return
    try {
      set({ settings: { ...ROUTER_DEFAULTS, ...(await hub.rest<RouterSettings>('/api/team/settings')) } })
    } catch (error) {
      console.warn('Router settings not loaded', error)
    }
  },
  save: async (patch) => {
    const before = get().settings
    set({ settings: { ...before, ...patch } })
    try {
      set({ settings: { ...ROUTER_DEFAULTS, ...(await hub.rest<RouterSettings>('/api/team/settings', patch)) } })
    } catch (error) {
      set({ settings: before })
      throw error
    }
  },
}))

/** The last routed task, so a short follow-up ("cheaper", "try again") stays with that bot. */
let lastRoute: { bot: string; tier?: string; at: number } | undefined

export async function routeMessage(text: string, home: string): Promise<RouteDecision> {
  return hub.rest<RouteDecision>('/api/team/route', {
    text, home, last: lastRoute?.bot, lastTier: lastRoute?.tier, lastAge: lastRoute ? (Date.now() - lastRoute.at) / 1000 : undefined,
  })
}

export function sendFeedback(kind: 'stronger' | 'change' | 'picked', bot: string, to?: string) {
  void hub.rest('/api/team/feedback', { kind, bot, to }).catch(() => {})
}

/** Opens a thread with the picked bot, keeps how it was handed over on the thread, and sends the task. */
export async function startRouted(r: { profile: string; task: string; tier?: 'fast' | 'deep'; model?: string; reason: string; by: string; attachments?: Attachment[] }): Promise<string> {
  lastRoute = { bot: r.profile, tier: r.tier, at: Date.now() }
  const threads = useThreads.getState()
  const key = await threads.create(r.profile, r.task)
  const id = key.slice(r.profile.length + 1)
  const route: ThreadRoute = { by: r.by, model: r.model ?? '', reason: r.reason, tier: r.tier ?? '' }
  void threads.update(r.profile, id, { route }).catch(() => {})
  const store = useGroove.getState()
  store.openChat(key)
  store.send(key, r.task, r.attachments ?? [], r.tier ? { tier: r.tier } : undefined)
  return key
}

/** Routes a task and starts it. Returns what the phone should show: the routed thread's key, a team answer, or the
 *  two bots to choose between. */
export type RouteOutcome =
  | { kind: 'started'; key: string }
  | { kind: 'answer'; text: string }
  | { kind: 'ask'; text: string; options: { bot: string; name: string }[]; decision: RouteDecision; task: string }

export async function routeAndStart(text: string, home: string, by: string, attachments?: Attachment[]): Promise<RouteOutcome> {
  const d = await routeMessage(text, home)
  if (d.kind === 'answer') return { kind: 'answer', text: d.answer ?? '' }
  if (d.kind === 'ask' && d.options?.length) {
    return { kind: 'ask', text: `${d.options.map((o) => firstName(o.name)).join(' or ')} for this one?`, options: d.options, decision: d, task: d.task || text }
  }
  const profile = d.bot ?? home
  const key = await startRouted({ profile, task: d.task || text, tier: d.tier, model: d.bot === profile ? d.model?.model : undefined, reason: d.reason ?? '', by, attachments })
  return { kind: 'started', key }
}

export interface RouterStats {
  days: number; messages: number; routedToBot: number; asked: number; answeredFree: number; deep: number
  stronger: number; changedBot: number; shadowDiffers: number; medianMs: number; laya: boolean
  models: Record<string, number>
  asks: { bots: string[]; times: number; picks: Record<string, number> }[]
  bots: Record<string, { messages: number; deep: number; movedAway: number; steppedUp: number }>
  lessons: { text: string; bot: string | null }[]
  team: { profile: string; name: string; job: string; draft: boolean; mode: string; home?: boolean }[]
  paidSpend?: Record<string, number>
}

export const routerStats = (days = 7) => hub.rest<RouterStats>(`/api/team/stats?days=${days}`)

export type Caps = { caps: Record<string, number>; spentToday: Record<string, number> }
export const loadCaps = () => hub.rest<Caps>('/api/team/caps')
export const saveCap = (profile: string, dollars: number | null) => hub.rest<Caps>('/api/team/caps', { caps: { [profile]: dollars } })

/** Providers with no per-use bill (subscriptions and local models): they get no dollar cap. */
export const FREE_PROVIDERS = new Set(['openai-codex', 'codex', 'ollama', 'llamacpp', 'custom', 'local', 'nous', 'copilot', 'claude-code', 'anthropic-oauth'])
