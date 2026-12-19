/** The team router (KHA-124): the hub decides who takes a message (hub/groove_hub/team_router.py). */
import { create } from 'zustand'
import { hub } from './hub'
import { useGroove } from './store'
import { useThreads } from './threads'

export interface RouteDecision {
  kind: 'bot' | 'ask' | 'answer'
  bot?: string
  name?: string
  task?: string
  tier?: 'fast' | 'deep'
  model?: { provider?: string; model?: string } | null
  reason?: string
  tierReason?: string
  options?: { bot: string; name: string }[]
  answer?: string
  router?: string
}

export interface RouterSettings { enabled: boolean; name: string; topicLive: boolean; askWhenClose: boolean }

const DEFAULTS: RouterSettings = { enabled: true, name: 'Sauron', topicLive: false, askWhenClose: true }

interface RouterState {
  settings: RouterSettings
  load: () => Promise<void>
  save: (patch: Partial<RouterSettings>) => Promise<void>
}

export const useRouter = create<RouterState>((set, get) => ({
  settings: DEFAULTS,
  load: async () => {
    if (hub.demo) return
    try {
      set({ settings: { ...DEFAULTS, ...(await hub.rest<RouterSettings>('/api/team/settings')) } })
    } catch (error) {
      console.warn('Router settings not loaded', error)
    }
  },
  save: async (patch) => {
    const before = get().settings
    set({ settings: { ...before, ...patch } })
    try {
      set({ settings: { ...DEFAULTS, ...(await hub.rest<RouterSettings>('/api/team/settings', patch)) } })
    } catch (error) {
      set({ settings: before })
      throw error
    }
  },
}))

export async function routeMessage(text: string, home: string, last?: { bot: string; tier?: string; at: number }): Promise<RouteDecision> {
  return hub.rest<RouteDecision>('/api/team/route', {
    text, home, last: last?.bot, lastTier: last?.tier, lastAge: last ? (Date.now() - last.at) / 1000 : undefined,
  })
}

export function sendFeedback(kind: 'stronger' | 'change' | 'picked', bot: string, to?: string) {
  void hub.rest('/api/team/feedback', { kind, bot, to }).catch(() => {})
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

/** "@Co" at the cursor: the partial name being typed, or undefined. */
export function atQuery(text: string, caret: number): string | undefined {
  const m = /(?:^|\s)@([\w-]*)$/.exec(text.slice(0, caret))
  return m ? m[1] : undefined
}

/** Opens a thread with the picked bot, keeps how it was handed over on the thread, opens it and sends the task. */
export async function startRouted(r: { profile: string; task: string; tier?: 'fast' | 'deep'; model?: string; reason: string; by: string },
  open: (chatKey: string) => void): Promise<string> {
  const threads = useThreads.getState()
  const key = await threads.create(r.profile, r.task)
  const id = key.slice(r.profile.length + 1)
  void threads.update(r.profile, id, { route: { by: r.by, model: r.model ?? '', reason: r.reason, tier: r.tier ?? '' } }).catch(() => {})
  open(key)
  await useGroove.getState().send(key, r.task, r.tier ? { tier: r.tier } : undefined)
  return key
}

/** "gpt-6-luna" -> "Luna", "gpt-6.1-terra" -> "Terra"; other names as they are. */
export function modelLabel(model?: string): string {
  if (!model) return ''
  const m = /^gpt-[\d.]+-(\w+)$/.exec(model)
  return m ? m[1][0].toUpperCase() + m[1].slice(1) : model
}
