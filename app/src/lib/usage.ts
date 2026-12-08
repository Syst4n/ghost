/** Settings → Usage on the PC and the iPhone: which models the bots used, how many tokens, and what it cost.
 *  The hub adds it up from each bot's Hermes records (`/api/usage`); this file shapes it for both apps' bars. */
import type { KeyCheck } from './providerKey'
import { computerWord } from './hub'

export interface UsageModel {
  model: string; name: string; provider: string; cost: number; input: number; output: number; sessions: number
  bots: string[]; estimated: boolean; subscription: boolean
}
export interface UsageBot { profile: string; name: string; cost: number; tokens: number; sessions: number }
export interface UsageDay { date: string; cost: number; tokens: number }
/** One allowance window of a subscription plan (e.g. ChatGPT/Codex "Session" and "Weekly"). */
export interface UsageWindow { label: string; usedPercent: number | null; resetAt: number | null; detail: string | null; scope: string }
export interface Subscription {
  available: boolean; provider?: string; plan?: string | null; title?: string
  windows?: UsageWindow[]; fetchedAt?: number | null; reason?: string
  /** Only on `?summary=subscription`: paid API dollars over the last `days` days. */
  spend?: WeekSpend | null
}
/** What the bots spent through paid APIs (OpenRouter, API keys) lately; a subscription adds nothing. */
export interface WeekSpend { days: number; cost: number; estimated: boolean; top?: { name: string; cost: number }[] }
export interface Usage {
  days: number
  total: { cost: number; tokens: number; sessions: number; estimated: boolean }
  models: UsageModel[]
  bots: UsageBot[]
  daily: UsageDay[]
  openrouter: KeyCheck | null
  subscription?: Subscription
}

const PROVIDERS: Record<string, string> = {
  openrouter: 'OpenRouter', 'openai-codex': 'ChatGPT', openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Google',
  google: 'Google', xai: 'xAI', deepseek: 'DeepSeek', get custom() { return `This ${computerWord()}` }, get ollama() { return `This ${computerWord()}` }, zai: 'Z.ai', nous: 'Nous',
}
const providerName = (slug: string) => PROVIDERS[slug] ?? slug

export const USAGE_RANGES = [7, 30, 90] as const

export const usagePath = (days: number) => `/api/usage?days=${days}&tz=${new Date().getTimezoneOffset()}`

/** The last answer for each range, kept while the app runs, so Usage and costs opens and switches between 7, 30
 *  and 90 days at once and refreshes underneath (Owner, 8 Dec 2026: slow to open and glitchy when switching). */
const keptUsage = new Map<number, Usage>()
export const usageKept = (days: number): Usage | null => keptUsage.get(days) ?? null
export const keepUsage = (days: number, usage: Usage) => { keptUsage.set(days, usage) }
export const subscriptionPath = '/api/usage?summary=subscription'
export const USAGE_REFRESH_MS = 60_000

export type UsageTone = 'ok' | 'high' | 'full'
export interface MeterWindow { label: string; percent: number; reset: string; tone: UsageTone }
export interface MeterSpend { display: string; label: string; top: { name: string; display: string }[] }
export interface UsageMeter {
  windows: MeterWindow[]; percent: number | null; tone: UsageTone; plan: string; label: string; spend: MeterSpend | null
}

const tone = (percent: number): UsageTone => (percent >= 90 ? 'full' : percent >= 75 ? 'high' : 'ok')

/** The plan meter at the top of Home (iPhone) and the sidebar (PC): one slim bar per allowance window (ChatGPT's
 *  "Session" and "Weekly") and the fullest one's percent. Null when the plan's numbers aren't known, so the app
 *  shows nothing instead of an empty ring (Owner, 7 Dec 2026: redesign it and move it somewhere suitable). */
export function usageMeter(subscription?: Subscription): UsageMeter | null {
  const windows = subscription?.available ? (subscription.windows ?? []).flatMap((window): MeterWindow[] => {
    if (typeof window.usedPercent !== 'number' || !Number.isFinite(window.usedPercent)) return []
    const percent = Math.max(0, Math.min(100, Math.round(window.usedPercent)))
    return [{ label: window.label, percent, reset: resetLabel(window.resetAt), tone: tone(percent) }]
  }).slice(0, 3) : []
  const spend = meterSpend(subscription?.spend)
  if (!subscription || (!windows.length && !spend)) return null
  const percent = windows.length ? Math.max(...windows.map((w) => w.percent)) : null
  const plan = subscriptionTitle(subscription)
  const parts = windows.length ? [`${plan}: ${windows.map((w) => `${w.label} ${w.percent}% used${w.reset ? `, ${w.reset}` : ''}`).join('; ')}`] : []
  if (spend) parts.push(spend.label)
  return { windows, percent, tone: tone(percent ?? 0), plan, label: parts.join('. '), spend }
}

/** Dollars beside the plan meter: what paid API models cost over the last week (8 Dec 2026, Owner: add API spend
 *  next to the Codex usage, weekly). A week without paid usage shows "$0" so the meter keeps its place. */
export function meterSpend(spend?: WeekSpend | null): MeterSpend | null {
  if (!spend || typeof spend.cost !== 'number' || !Number.isFinite(spend.cost)) return null
  const cost = spend.cost
  const amount = cost <= 0 ? '$0' : cost < 0.01 ? '<$0.01' : cost >= 10 ? `$${Math.round(cost)}` : `$${cost.toFixed(2)}`
  const when = spend.days === 7 ? 'this week' : `in ${spend.days} days`
  return {
    display: `${spend.estimated && cost > 0 ? '~' : ''}${amount}`,
    label: cost > 0 ? `API spend ${when}: ${spend.estimated ? 'about ' : ''}${money(cost)}` : `No paid API usage ${when}`,
    top: (spend.top ?? []).filter((m) => m.cost > 0).slice(0, 3).map((m) => ({ name: m.name, display: money(m.cost) })),
  }
}

export function money(usd: number): string {
  if (!usd) return '$0'
  if (usd < 0.01) return '<$0.01'
  return usd < 100 ? `$${usd.toFixed(2)}` : `$${Math.round(usd).toLocaleString('en-US')}`
}

export function tokens(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K`
  return String(Math.round(n))
}

/** Bars show money when anything cost money, otherwise tokens (a ChatGPT subscription costs nothing per chat). */
export const byCost = (u: Usage) => u.total.cost > 0

export interface UsageBar { key: string; label: string; detail: string; value: number; display: string }

export function modelBars(u: Usage): UsageBar[] {
  const cost = byCost(u)
  return u.models.slice(0, 12).map((m) => ({
    key: `${m.provider}|${m.model}`,
    label: m.name || m.model,
    detail: [m.subscription ? `${providerName(m.provider)} subscription` : providerName(m.provider), `${tokens(m.input + m.output)} tokens`, m.bots.join(', ')].filter(Boolean).join(' · '),
    value: cost ? m.cost : m.input + m.output,
    display: cost ? (m.subscription && !m.cost ? 'Included' : `${m.estimated ? '~' : ''}${money(m.cost)}`) : tokens(m.input + m.output),
  }))
}

export function botBars(u: Usage): UsageBar[] {
  const cost = byCost(u)
  return u.bots.slice(0, 12).map((b) => ({
    key: b.profile, label: b.name, detail: `${b.sessions} chat${b.sessions === 1 ? '' : 's'} · ${tokens(b.tokens)} tokens`,
    value: cost ? b.cost : b.tokens, display: cost ? money(b.cost) : tokens(b.tokens),
  }))
}

/** One column per day; for 90 days, one per week so the columns stay readable on a phone. */
export function dayColumns(u: Usage): { label: string; value: number; display: string }[] {
  const cost = byCost(u)
  const step = u.daily.length > 31 ? 7 : 1
  const out: { label: string; value: number; display: string }[] = []
  for (let i = 0; i < u.daily.length; i += step) {
    const chunk = u.daily.slice(i, i + step)
    const value = chunk.reduce((n, d) => n + (cost ? d.cost : d.tokens), 0)
    const first = new Date(`${chunk[0]!.date}T12:00:00`)
    out.push({
      label: first.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
      value,
      display: cost ? money(value) : tokens(value),
    })
  }
  return out
}

export function usageHeadline(u: Usage): string {
  const spent = byCost(u) ? `${u.total.estimated ? 'About ' : ''}${money(u.total.cost)} spent` : 'No paid usage'
  return `${spent} · ${tokens(u.total.tokens)} tokens · ${u.total.sessions} chat${u.total.sessions === 1 ? '' : 's'}`
}

export function creditLine(c: KeyCheck | null): string {
  if (!c || c.valid === false || c.usage == null) return ''
  return c.limit != null ? `OpenRouter key: ${money(c.usage)} of ${money(c.limit)} used` : `OpenRouter key: ${money(c.usage)} used in total`
}

/** "resets in 3h" / "resets Tue 14:00" for a subscription window's reset time (epoch seconds), or ''. */
export function resetLabel(resetAt: number | null | undefined): string {
  if (!resetAt) return ''
  const ms = resetAt * 1000 - Date.now()
  if (ms <= 0) return 'resets now'
  const mins = Math.round(ms / 60000)
  if (mins < 60) return `resets in ${mins}m`
  const hrs = ms / 3.6e6
  if (hrs < 24) return `resets in ${Math.round(hrs)}h`
  const when = new Date(resetAt * 1000)
  return `resets ${when.toLocaleDateString('en-GB', { weekday: 'short' })} ${when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

/** The plan heading, e.g. "ChatGPT Plus plan" when known, else "ChatGPT subscription". */
export function subscriptionTitle(s: Subscription): string {
  const who = s.provider === 'openai-codex' ? 'ChatGPT' : providerName(s.provider ?? '')
  return s.plan ? `${who} ${s.plan} plan` : `${who} subscription`
}
