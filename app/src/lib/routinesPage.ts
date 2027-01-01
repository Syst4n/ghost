/**
 * The Routines window (KHA-164), shared by the PC/Mac/web app and the iPhone: every bot's routines in one list, what to say
 * about each, and the editor's draft. Times are shown and typed on the owner's own clock; the hub keeps each routine on the
 * bots' clock, so they are moved there and back here.
 */
import type { Routine } from '../types'
import { describeWhen } from './routines'
import { steadyLoad, withKnown } from './lastKnown'

export type RoutineRow = Routine & { profile: string }
export interface ModelRef { provider: string; model: string }
export interface AllRoutines {
  routines: RoutineRow[]
  /** Bots whose routines could not be read. */
  failed: string[]
  /** The bots' clock, for a new routine. */
  offset: number
  models: ModelRef[]
  /** Each bot's own model. */
  own: Record<string, string>
}
export interface Suggested { name: string; prompt: string; when: string; profile: string; why: string; model: ModelRef | null; same: { id: string; name: string; profile: string } | null }

/** What the editor changes. `when` is on the owner's clock. */
export interface RoutineDraft {
  id?: string
  /** The bot that has it now ('' for a new one), and the one it is for. */
  from: string
  profile: string
  name: string
  prompt: string
  when: string
  model: ModelRef | null
  /** As it was, to send an unchanged time back exactly as the hub had it. */
  was?: { when: string; raw: string }
  /** The hub can only show this time on the bots' clock. */
  theirClock?: boolean
  offset?: number
  tied?: boolean
  why?: string
  best?: string
  same?: Suggested['same']
}

// ---------------------------------------------------------------------------- times

/** Minutes the owner's clock is ahead of the bots' clock. */
export const clockShift = (offset: number | undefined, now = new Date()) => (offset === undefined ? 0 : -now.getTimezoneOffset() - offset)

const two = (n: number) => String(n).padStart(2, '0')
const DAY = 24 * 60

function days(field: string): number[] | null {
  if (field === '*') return []
  const out: number[] = []
  for (const part of field.split(',')) {
    const m = /^([0-7])(?:-([0-7]))?$/.exec(part)
    if (!m || Number(m[2] ?? m[1]) < Number(m[1])) return null
    for (let d = Number(m[1]); d <= Number(m[2] ?? m[1]); d++) out.push(d % 7)
  }
  return [...new Set(out)].sort((a, b) => a - b)
}

/** The same moment on a clock that is `minutes` ahead; null when it can't be written there as one schedule. */
export function shiftWhen(when: string, minutes: number): string | null {
  if (!minutes || /^(every|in)\s/i.test(when)) return when
  const once = /^(?:once at\s+)?(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/i.exec(when)
  if (once) {
    const [y, mo, d, h, m] = once.slice(1).map(Number) as [number, number, number, number, number]
    return new Date(Date.UTC(y, mo - 1, d, h, m + minutes)).toISOString().slice(0, 16)
  }
  const f = when.trim().split(/\s+/)
  if (f.length !== 5) return null
  const [min, hour, dom, month, dow] = f as [string, string, string, string, string]
  if (hour === '*' && minutes % 60 === 0) return when
  if (!/^\d+$/.test(min) || !/^\d+(,\d+)*$/.test(hour)) return null
  const at = hour.split(',').map((h) => Number(h) * 60 + Number(min) + minutes)
  const over = [...new Set(at.map((t) => Math.floor(t / DAY)))]
  const list = days(dow)
  if (!list || ((dom !== '*' || month !== '*' || list.length) && (over.length > 1 || (over[0] && (dom !== '*' || month !== '*'))))) return null
  const inDay = at.map((t) => ((t % DAY) + DAY) % DAY).sort((a, b) => a - b)
  const moved = list.length && over[0] ? list.map((d) => (d + over[0]! + 7) % 7).sort((a, b) => a - b).join(',') : dow
  return `${inDay[0]! % 60} ${inDay.map((t) => Math.floor(t / 60)).join(',')} ${dom} ${month} ${moved}`
}

/** A plain weekly time as the editor's day buttons and time field; [] is every day. Null for anything else. */
export function readWhen(when: string): { days: number[]; time: string } | null {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(when.trim())
  const list = m && days(m[3]!)
  return m && list && Number(m[1]) < 60 && Number(m[2]) < 24 ? { days: list.length === 7 ? [] : list, time: `${two(Number(m[2]))}:${two(Number(m[1]))}` } : null
}

/** Null until the time is a real one ("7:30" is fine). */
export function writeWhen(list: number[], time: string): string | null {
  const m = /^(\d{1,2})[:.](\d\d)$/.exec(time.trim())
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return `${Number(m[2])} ${Number(m[1])} * * ${list.length && list.length < 7 ? [...list].sort((a, b) => a - b).join(',') : '*'}`
}

export const sayWhen = (when: string) => describeWhen(when, true)
/** For a narrow row: "Daily 18:30", "Sunday 17:00". */
export const sayWhenShort = (when: string) => sayWhen(when).replace(/^Every day at /, 'Daily ').replace(/^Every (\w+day) at /, '$1 ')

/** A routine's time on the owner's clock, or as the hub has it when it can't be moved. */
export function ownWhen(r: Routine, now = new Date()): { when: string; theirClock: boolean } {
  const raw = r.when || r.schedule
  const own = shiftWhen(raw, clockShift(r.offset, now))
  return { when: own ?? raw, theirClock: own === null }
}

/** Hermes writes microseconds, which not every phone reads. */
const date = (iso: string) => new Date(iso.replace(/(\.\d{3})\d+/, '$1'))
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "today at 05:00", "yesterday at 18:30", "on 21 Dec at 09:00". */
export function sayMoment(iso: string | null | undefined, now = new Date()): string {
  const at = iso ? date(iso) : null
  if (!at || Number.isNaN(at.getTime())) return ''
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const off = Math.round((start(at) - start(now)) / (DAY * 60_000))
  const day = off === 0 ? 'today' : off === -1 ? 'yesterday' : off === 1 ? 'tomorrow' : `on ${at.getDate()} ${MONTHS[at.getMonth()]}`
  return `${day} at ${two(at.getHours())}:${two(at.getMinutes())}`
}

// ---------------------------------------------------------------------------- the list

export const needsLook = (r: Routine) => r.enabled && !r.running && !!r.problem
export const failedCount = (data: AllRoutines | null) => data?.routines.filter(needsLook).length ?? 0

export function groupRoutines(rows: RoutineRow[]): { name: string; rows: RoutineRow[] }[] {
  return [
    { name: 'Needs a look', rows: rows.filter(needsLook) },
    { name: 'On', rows: rows.filter((r) => r.enabled && !needsLook(r)) },
    { name: 'Off', rows: rows.filter((r) => !r.enabled) },
  ].filter((g) => g.rows.length)
}

export function sumLine(rows: Routine[]): string {
  const bad = rows.filter(needsLook).length
  return `${bad ? `${bad} failed, ` : ''}${rows.filter((r) => r.enabled).length} on`
}

/** The third line of a row: what happened last. */
export function noteOf(r: Routine, bot: string, now = new Date()): { text: string; tone: 'bad' | 'busy' | 'good' | 'plain' } {
  if (r.running) return { text: 'Running now...', tone: 'busy' }
  if (needsLook(r)) {
    const at = sayMoment(r.problem!.at, now)
    return { text: at ? `${r.problem!.missed ? 'Missed' : 'Failed'} ${at}. ${r.problem!.text}` : r.problem!.text, tone: 'bad' }
  }
  const ago = r.lastRun ? now.getTime() - date(r.lastRun).getTime() : Infinity
  if (ago < 5 * 60_000 && !r.problem) return { text: `Ran just now. The answer is in ${bot}’s chat.`, tone: 'good' }
  if (!r.enabled) return { text: r.state === 'completed' ? 'Done' : 'Off for now', tone: 'plain' }
  if (r.lastRun) return { text: `Ran ${sayMoment(r.lastRun, now)}`, tone: 'plain' }
  const next = sayMoment(r.next, now)
  return { text: next ? `First run ${next}` : 'Not run yet', tone: 'plain' }
}

// ---------------------------------------------------------------------------- the editor

export function draftOf(r: RoutineRow, now = new Date()): RoutineDraft {
  const { when, theirClock } = ownWhen(r, now)
  return { id: r.id, from: r.profile, profile: r.profile, name: r.name, prompt: r.prompt ?? '', when, model: r.model ?? null,
    was: { when, raw: r.when || r.schedule }, theirClock, offset: r.offset, tied: r.tied }
}

export const emptyDraft = (profile = ''): RoutineDraft => ({ from: '', profile, name: '', prompt: '', when: '', model: null })

export const draftFrom = (s: Suggested): RoutineDraft => ({ ...emptyDraft(s.profile), name: s.name, prompt: s.prompt, when: s.when, model: s.model,
  why: s.why, best: s.profile, same: s.same })

/** What to send to /api/routines/suggest: the sentence, and the owner's own time for "tomorrow" and "at 7". */
export function suggestBody(text: string, now = new Date()) {
  return { text: text.trim(), now: `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}T${two(now.getHours())}:${two(now.getMinutes())}` }
}

/** The line under the bots: why this one, or that another fits better. */
export function botNote(d: RoutineDraft, name: (profile: string) => string): string {
  if (d.tied) return 'It uses files of this bot, so it can’t move to another one.'
  if (d.id && d.profile !== d.from) return `It moves to ${name(d.profile)} when you save.`
  if (!d.best) return ''
  return d.profile === d.best ? d.why ?? '' : `${name(d.profile)} can do it, but ${name(d.best)} fits this better.`
}

/** What to send to /api/routines/save, or what is still missing. */
export function saveBody(d: RoutineDraft, hubOffset: number | undefined, now = new Date()): { body: Record<string, unknown> } | { missing: string } {
  if (!d.profile) return { missing: 'Pick a bot.' }
  if (!d.prompt.trim()) return { missing: 'Say what to do.' }
  if (!d.when.trim()) return { missing: 'Pick when it runs.' }
  const same = d.was && d.was.when === d.when
  const when = same ? d.was!.raw : shiftWhen(d.when, -clockShift(d.id ? d.offset ?? hubOffset : hubOffset, now))
  if (!when) return { missing: 'That time can’t be used. Pick another one.' }
  return { body: { profile: d.id ? d.from : d.profile, ...(d.id ? { id: d.id } : {}), name: d.name.trim(), when, prompt: d.prompt.trim(), model: d.model,
    ...(d.id && d.profile !== d.from ? { to: d.profile } : {}) } }
}

/** The quick picks: the time it has first. */
export function whenPicks(d: RoutineDraft): string[] {
  return [...new Set([d.was?.when ?? d.when, '0 7 * * *', '0 9 * * 1'].filter(Boolean))]
}

/** The bot it is for first, then the rest in their order. */
export function botOrder<T extends { profile: string; hidden?: boolean }>(bots: T[], first: string): T[] {
  const shown = bots.filter((b) => !b.hidden || b.profile === first)
  return [...shown.filter((b) => b.profile === first), ...shown.filter((b) => b.profile !== first)]
}

/** The models to choose from, with the one it is set to when that is another. */
export function modelPicks(data: AllRoutines | null, set: ModelRef | null): ModelRef[] {
  const list = data?.models ?? []
  return set && !list.some((m) => m.model === set.model) ? [...list, set] : list
}

export function modelNote(d: RoutineDraft, data: AllRoutines | null, bot: string, label: (model: string) => string): string {
  if (!d.model) {
    const own = data?.own[d.profile]
    return own ? `Automatic uses ${bot || 'the bot'}’s own model, ${label(own)}.` : 'Automatic uses the bot’s own model.'
  }
  const strong = (data?.models.length ?? 0) > 1 && data!.models[data!.models.length - 1]!.model === d.model.model
  const what = strong ? `${label(d.model.model)} thinks harder and uses more of your usage.` : d.model.model === data?.models[0]?.model ? `${label(d.model.model)} is quick and uses less.` : ''
  return `${what} No backup model steps in when its usage runs out.`.trim()
}

// ---------------------------------------------------------------------------- reading and changing them

type Rest = <T>(path: string, body?: unknown) => Promise<T>
export interface RoutinesState {
  data: AllRoutines | null
  error: string
  /** The last read failed: the list is the last known one, and the app keeps trying. */
  late: boolean
  load: () => Promise<void>
  toggle: (r: RoutineRow, enabled: boolean) => Promise<void>
  run: (r: RoutineRow) => Promise<void>
  /** The X beside a failure: seen, take it away. */
  dismiss: (r: RoutineRow) => Promise<void>
  /** Throws with words for the owner. */
  save: (body: Record<string, unknown>) => Promise<void>
  remove: (r: { id: string; profile: string }) => Promise<void>
}

/** The state both apps keep (each in its own store). onRows: one bot's routines changed. live: there is a computer to ask. */
export function routinesState(rest: Rest, set: (patch: Partial<RoutinesState>) => void, get: () => RoutinesState,
  onRows: (profile: string, rows: Routine[]) => void = () => {}, live: () => boolean = () => true): RoutinesState {
  let writes = 0
  const put = (profile: string, rows: Routine[]) => {
    const data = get().data
    if (data) {
      // One bot's rows change where they stand, so the list doesn't jump.
      const others = [...new Set([...data.routines.map((r) => r.profile), profile])]
      const by = (p: string) => (p === profile ? rows.map((r) => ({ ...r, profile })) : data.routines.filter((r) => r.profile === p))
      set({ data: { ...data, routines: others.flatMap(by) } })
    }
    onRows(profile, rows)
  }
  const change = async (path: string, body: Record<string, unknown> & { profile?: unknown }) => {
    writes++
    try {
      put(String(body.profile), (await rest<{ routines: Routine[] }>(path, body)).routines)
    } finally {
      writes++ // a list asked for before or during this is older than what it changed
    }
  }
  /** For the switch and Run now: the reason goes above the list. */
  const quick = async (work: () => Promise<void>) => {
    set({ error: '' })
    try { await work() } catch (e) { set({ error: (e as Error).message }); await get().load() }
  }
  const mark = (r: RoutineRow, patch: Partial<Routine>) => {
    const data = get().data
    if (data) set({ data: { ...data, routines: data.routines.map((x) => (x.id === r.id && x.profile === r.profile ? { ...x, ...patch } : x)) } })
  }
  return {
    data: null,
    error: '',
    late: false,
    load: steadyLoad(async (isCurrent) => {
      const before = writes
      try {
        const data = await rest<AllRoutines>('/api/routines/all')
        if (isCurrent()) set(before === writes ? { data: withKnown(data, get().data), late: false } : { late: false })
        return true
      } catch {
        if (isCurrent()) set({ late: true })
        return false
      }
    }, live),
    toggle: (r, enabled) => quick(() => { mark(r, { enabled }); return change('/api/routines/toggle', { profile: r.profile, id: r.id, enabled }) }),
    run: (r) => quick(() => { mark(r, { running: true }); return change('/api/routines/run', { profile: r.profile, id: r.id }) }),
    dismiss: (r) => quick(() => { mark(r, { problem: null }); return change('/api/routines/dismiss', { profile: r.profile, id: r.id }) }),
    save: async (body) => {
      await change('/api/routines/save', body)
      if (body.to) await get().load()
    },
    remove: (r) => change('/api/routines/delete', { profile: r.profile, id: r.id }),
  }
}

/** How soon to read the list again. */
export const readAgain = (data: AllRoutines | null) => (data?.routines.some((r) => r.running) ? 4_000 : 60_000)
