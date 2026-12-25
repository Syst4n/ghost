/**
 * The Ask box's half of routing through Sauron (KHA-129): what the box and the main window share, and the live
 * preview the box asks for while Owner types. Loads no store, so the box window stays light (it has no socket).
 */
import { restOnce } from './hub'

/** The router's name, the main bot, and the last routed task (for follow-ups), written by the main window. */
export const ROUTER_NAME_KEY = 'ghost.routerName'
export const BOX_HOME_KEY = 'ghost.homeBot'
export const BOX_LAST_KEY = 'ghost.boxLastRoute'

export interface LastRoute { bot: string; tier?: string; at: number }

export function readLast(): LastRoute | undefined {
  try {
    const last = JSON.parse(localStorage.getItem(BOX_LAST_KEY) ?? 'null') as LastRoute | null
    return last && typeof last.bot === 'string' && typeof last.at === 'number' ? last : undefined
  } catch {
    return undefined
  }
}

export function writeLast(last: LastRoute) {
  try { localStorage.setItem(BOX_LAST_KEY, JSON.stringify(last)) } catch { /* storage off */ }
}

/** Who would take the words (teamRouter.RouteDecision, the parts the box uses). */
export interface Preview {
  kind: 'bot' | 'ask' | 'answer'
  bot?: string
  name?: string
  tier?: 'fast' | 'deep'
  model?: { provider?: string; model?: string } | null
  reason?: string
  options?: { bot: string; name: string }[]
  answer?: string
  router?: string
}

/** What the box is told after a send it still shows (Settings › Show answers in the box). */
export interface BoxRoute { chatKey: string; bot: string; name: string; model?: string; reason?: string; router: string }

/** The box's live look while Owner types: who would take it. Local (Laya and the rules), free, not logged. */
export function previewRoute(text: string, signal?: AbortSignal): Promise<Preview> {
  const last = readLast()
  return restOnce<Preview>('/api/team/route', {
    text, preview: true, home: localStorage.getItem(BOX_HOME_KEY) || undefined,
    last: last?.bot, lastTier: last?.tier, lastAge: last ? (Date.now() - last.at) / 1000 : undefined,
  }, signal)
}

/** The topic check didn't answer in time, so the router fell back to the main bot: not a real pick to show. */
export const isFallback = (p: Preview) => /topic check unavailable/i.test(p.reason ?? '')

/** What the box sends with the bot it showed, so the hub doesn't route the same words again. */
export interface BoxPick { from: 'router' | 'you'; reason?: string; tier?: 'fast' | 'deep' }

/** "gpt-6-luna" -> "Luna" (as teamRouter.modelLabel, which loads the store). */
export function modelName(model?: string): string {
  const m = /^gpt-[\d.]+-(\w+)$/.exec(model ?? '')
  return m ? m[1][0].toUpperCase() + m[1].slice(1) : model ?? ''
}
