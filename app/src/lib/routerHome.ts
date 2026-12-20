/**
 * What Sauron's front door shows (Owner, 20 Dec 2026: "saurons page should be interactive and shows suggestions that
 * i really do need to see instead of showing static options and also 'Who Should…' should be dynamic"). Built from
 * what the apps already keep live: the threads and their states, unread bot chats and the bots' routines.
 *
 * The headline says what matters most right now (something waits on you, bots at work, an answer is in, a routine is
 * due); with nothing going on it greets by time of day. The suggestions are things to open (an OK to give, a
 * question to answer, an answer to read, a reply, a routine coming up) and, to fill the rest, asks that fit the time
 * of day and the team. Shared by the PC/web app and the iPhone.
 * No package imports: the app tests run this file directly in Node.
 */
import type { Bot, Routine } from '../types'
import type { BotTask } from './tasks'

export type RouterAction =
  /** Open a chat: a thread's key or a bot's own chat. */
  | { kind: 'open'; chatKey: string; profile: string }
  /** Open a bot's routines. */
  | { kind: 'routine'; profile: string; id: string }
  /** Give the words to the router, as if typed. */
  | { kind: 'send'; text: string }

export type SuggestionTone = 'needs' | 'failed' | 'answer' | 'reply' | 'routine' | 'idea'

export interface RouterSuggestion {
  id: string
  /** The main words on the row. */
  text: string
  /** The small line under it ("Annatar needs your OK"), if any. */
  detail?: string
  /** The bot the row is about: its face goes in front. */
  profile?: string
  tone: SuggestionTone
  action: RouterAction
}

export interface RouterHomeInput {
  bots: Pick<Bot, 'profile' | 'name' | 'hidden' | 'preview' | 'home' | 'featured'>[]
  tasks: BotTask[]
  /** Archived or ended threads: left out. */
  hidden?: ReadonlySet<string>
  /** Chats already shown elsewhere on the page (the iPhone's work cards): not repeated as suggestions. */
  shown?: ReadonlySet<string>
  /** Bots whose own chat has a reply Owner hasn't read. */
  unread?: Record<string, boolean | undefined>
  routines?: { profile: string; routine: Pick<Routine, 'id' | 'name' | 'enabled' | 'next' | 'prompt'> }[]
  now?: Date
  /** 0 to 1: picks among lines that fit, so one visit keeps its words. */
  pick?: number
  /** At most this many suggestions (default 4). */
  max?: number
}

export interface RouterHome {
  /** The big line ("Annatar needs your OK", "3 bots are at work", "Who should I put to work?"). */
  title: string
  /** The line under it, or undefined for the page's own default. */
  sub?: string
  suggestions: RouterSuggestion[]
}

/** An answer counts as new this long after it came in. */
const FRESH_S = 6 * 3600
/** A failed task is shown for a day. */
const FAILED_S = 24 * 3600
/** Routines due within this many hours are shown. */
const SOON_H = 24

const first = (name: string) => name.trim().split(/\s+/)[0] ?? ''
const short = (text: string, max = 60) => {
  const one = text.replace(/\s+/g, ' ').replace(/[*_`#>]/g, '').trim()
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one
}
const titleOf = (t: Pick<BotTask, 'title' | 'request' | 'answer'>) => short(t.title?.trim() || t.request.trim() || t.answer.trim() || 'Untitled', 60)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const choose = <T,>(list: T[], pick: number): T => list[Math.min(list.length - 1, Math.floor(Math.max(0, pick) * list.length))]!

/** "9:00 PM". */
function clock(h: number, m: number) {
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** A routine's next run ("2026-12-20T21:00:00+04:00") as a time and how far off it is. The clock is the PC's own
 *  (the hub writes it), the day is said from the device's today/tomorrow. */
export function routineWhen(iso: string | null | undefined, now = new Date()): { at: number; text: string } | undefined {
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/.exec(iso ?? '')
  if (!m) return undefined
  const at = Date.parse(iso!)
  if (!Number.isFinite(at)) return undefined
  const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((day.getTime() - today.getTime()) / 86400000)
  const time = clock(Number(m[4]), Number(m[5]))
  const mins = Math.round((at - now.getTime()) / 60000)
  const text = mins >= 0 && mins < 60 ? (mins <= 1 ? 'now' : `in ${mins} min`)
    : days === 0 ? `today at ${time}` : days === 1 ? `tomorrow at ${time}` : `${Number(m[3])}/${Number(m[2])} at ${time}`
  return { at, text }
}

/** "Morning", "afternoon", "evening", "night" for the greeting lines. */
function period(hour: number) {
  return hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : hour >= 17 && hour < 22 ? 'evening' : 'night'
}

/** Short enough for one line on a phone; the old question stays one of them. */
const IDLE_TITLES = {
  morning: ['What’s first today?', 'Who should I put to work?', 'What should we start on?'],
  afternoon: ['Who should I put to work?', 'What’s next on the list?', 'Anything to hand off?'],
  evening: ['Anything for tonight?', 'Who should I put to work?', 'Ready for tomorrow?'],
  night: ['Still up? What needs doing?', 'Who should I put to work?', 'Anything for the morning?'],
}

/** Asks that fit the time of day: each goes to the router, which answers team questions itself for free. */
const IDEAS = {
  morning: ['What’s on my calendar today?', 'Any important emails this morning?', 'Plan my day'],
  afternoon: ['Catch me up on today', 'Any important emails I missed?', 'What’s left on my calendar today?'],
  evening: ['What did the team get done today?', 'What’s on my calendar tomorrow?', 'Remind me of anything due tomorrow'],
  night: ['What’s on my calendar tomorrow?', 'What did the team get done today?', 'Set a reminder for tomorrow morning'],
}

export function routerHome(input: RouterHomeInput): RouterHome {
  const now = input.now ?? new Date()
  const nowS = now.getTime() / 1000
  const pick = input.pick ?? 0
  const max = input.max ?? 4
  const bots = input.bots.filter((b) => !b.hidden)
  const byProfile = new Map(bots.map((b) => [b.profile, b]))
  const botName = (profile: string) => first(byProfile.get(profile)?.name ?? profile) || profile
  const hidden = input.hidden ?? new Set<string>()
  const shown = input.shown ?? new Set<string>()
  const live = input.tasks.filter((t) => byProfile.has(t.profile) && !hidden.has(t.key) && !hidden.has(t.chatKey))
  const open = live.filter((t) => !t.done)
  const newest = (a: BotTask, b: BotTask) => (b.ts ?? 0) - (a.ts ?? 0)

  const needs = open.filter((t) => t.state === 'approval' || t.state === 'question').sort(newest)
  const working = open.filter((t) => t.state === 'working' || t.state === 'waiting').sort(newest)
  const failed = open.filter((t) => t.state === 'failed' && nowS - (t.ts ?? 0) < FAILED_S).sort(newest)
  // An answer in a thread that came in a little while ago (a bot's own chat speaks through its unread mark).
  const answers = open.filter((t) => t.state === 'answered' && t.chatKey !== t.profile && t.from === '' && nowS - (t.ts ?? 0) < FRESH_S).sort(newest)
  const unread = bots.filter((b) => input.unread?.[b.profile])
  const soon = (input.routines ?? []).filter((r) => r.routine.enabled && byProfile.has(r.profile))
    .map((r) => ({ ...r, when: routineWhen(r.routine.next, now) }))
    .filter((r) => r.when && r.when.at >= now.getTime() - 60000 && r.when.at - now.getTime() < SOON_H * 3600000)
    .sort((a, b) => a.when!.at - b.when!.at)

  // ---- suggestions, most pressing first
  const out: RouterSuggestion[] = []
  const add = (s: RouterSuggestion) => { if (out.length < max && !out.some((o) => o.id === s.id)) out.push(s) }
  for (const t of needs) {
    if (shown.has(t.chatKey)) continue
    add({ id: `needs-${t.key}`, text: titleOf(t), tone: 'needs', profile: t.profile, action: { kind: 'open', chatKey: t.chatKey, profile: t.profile },
      detail: t.state === 'approval' ? `${botName(t.profile)} needs your OK` : `${botName(t.profile)} has a question` })
  }
  for (const t of failed.slice(0, 1)) {
    if (shown.has(t.chatKey)) continue
    add({ id: `failed-${t.key}`, text: titleOf(t), tone: 'failed', profile: t.profile, action: { kind: 'open', chatKey: t.chatKey, profile: t.profile },
      detail: `${botName(t.profile)} couldn’t finish it` })
  }
  for (const t of answers.slice(0, 2)) {
    if (shown.has(t.chatKey)) continue
    add({ id: `answer-${t.key}`, text: titleOf(t), tone: 'answer', profile: t.profile, action: { kind: 'open', chatKey: t.chatKey, profile: t.profile },
      detail: `${botName(t.profile)} finished` })
  }
  for (const b of unread.slice(0, 2)) {
    if (shown.has(b.profile)) continue
    add({ id: `reply-${b.profile}`, text: b.preview?.trim() ? short(b.preview) : `New reply from ${first(b.name)}`, tone: 'reply', profile: b.profile,
      action: { kind: 'open', chatKey: b.profile, profile: b.profile }, detail: `${first(b.name)} replied` })
  }
  for (const r of soon.slice(0, 1)) {
    add({ id: `routine-${r.profile}-${r.routine.id}`, text: short(r.routine.name || r.routine.prompt || 'Routine'), tone: 'routine', profile: r.profile,
      action: { kind: 'routine', profile: r.profile, id: r.routine.id }, detail: `${botName(r.profile)} · ${r.when!.text}` })
  }
  // The rest, up to three rows: asks that fit the time of day, and the team's status while bots work.
  const p = period(now.getHours())
  const ideas: string[] = []
  if (working.length > 1) ideas.push('What is everyone doing?')
  // Start the list at a different line each visit, so the same three don't always lead.
  const pool = IDEAS[p]
  const start = Math.floor(Math.max(0, pick) * pool.length) % pool.length
  ideas.push(...pool.slice(start), ...pool.slice(0, start))
  const room = Math.max(0, Math.min(max, 3) - out.length)
  for (const text of ideas.slice(0, room)) add({ id: `idea-${text}`, text, tone: 'idea', action: { kind: 'send', text } })

  // ---- the headline: the most pressing thing, then the next one as the line under it
  const lines: { title: string; sub: string }[] = []
  if (needs.length === 1) {
    const t = needs[0]!
    lines.push({ title: t.state === 'approval' ? `${botName(t.profile)} needs your OK` : `${botName(t.profile)} has a question for you`,
      sub: `${titleOf(t)}` })
  } else if (needs.length > 1) {
    const who = [...new Set(needs.map((t) => botName(t.profile)))]
    lines.push({ title: `${plural(needs.length, 'thing')} need you`, sub: `${who.slice(0, 3).join(', ')}${who.length > 3 ? ' and more' : ''} are waiting on you` })
  }
  if (failed.length) lines.push({ title: `${botName(failed[0]!.profile)} couldn’t finish`, sub: `${titleOf(failed[0]!)} stopped with a problem` })
  if (working.length === 1) {
    const t = working[0]!
    lines.push({ title: `${botName(t.profile)} is on it`, sub: `${botName(t.profile)} is working on “${titleOf(t)}”` })
  } else if (working.length > 1) {
    const who = [...new Set(working.map((t) => botName(t.profile)))]
    lines.push({ title: who.length > 1 ? `${plural(who.length, 'bot')} are at work` : `${who[0]} is on ${working.length} things`,
      sub: `${plural(working.length, 'task')} running · who else should I put to work?` })
  }
  if (answers.length || unread.length) {
    const n = answers.length + unread.length
    const one = answers[0]?.profile ?? unread[0]?.profile ?? ''
    lines.push({ title: n === 1 ? `${botName(one)} has an answer for you` : `${n} answers are in`, sub: `${plural(n, 'new answer')} to read` })
  }
  if (soon[0] && soon[0].when!.at - now.getTime() < 3 * 3600000) {
    const r = soon[0]
    lines.push({ title: `Next up: ${short(r.routine.name || 'a routine', 28)}`, sub: `${botName(r.profile)} runs it ${r.when!.text}` })
  }
  if (!lines.length) {
    const title = choose(IDLE_TITLES[p], pick)
    const next = soon[0]
    return { title, sub: next ? `Next: ${short(next.routine.name || 'a routine', 40)} ${next.when!.text}` : undefined, suggestions: out }
  }
  const [top, second] = lines
  return { title: top!.title, sub: second ? second.title : top!.sub, suggestions: out }
}
