/**
 * The bots and routines lists never go empty because the computer is slow (KHA-159). Both apps keep the last lists they
 * got, show them at once on the next start, and read again by themselves until the computer answers. Shared by the
 * PC/Mac/web app and the iPhone; each app brings its own storage.
 */
import type { Bot } from '../types'
import type { AllRoutines, RoutineRow } from './routinesPage'

/** A read that takes longer than this is asked again. The hub answers within a second, so a longer one is stuck; should it
 *  still answer before the next one does, that answer is used. */
export const STUCK_MS = 6_000
/** 1, 2, 4, 8, then every 15 s. */
export const retryDelay = (fails: number) => Math.min(15_000, 1_000 * 2 ** (fails - 1))

/**
 * `read` as a load that is safe to call at any time. One runs at a time, so a slow computer isn't asked again and again;
 * a call during one runs once more after it, so it always sees what changed before the call. A failed read (false, a throw
 * or no answer) is tried again while `live`. `isCurrent` is false once a newer read has answered.
 */
export function steadyLoad(read: (isCurrent: () => boolean) => Promise<boolean>, live: () => boolean = () => true, stuckMs = STUCK_MS): () => Promise<void> {
  let running: Promise<void> | null = null
  let next: Promise<void> | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let latest = 0
  let answered = 0
  let fails = 0
  const once = async () => {
    clearTimeout(retry)
    const mine = ++latest
    let stuck: ReturnType<typeof setTimeout> | undefined
    const tooLong = new Promise<boolean>((done) => { stuck = setTimeout(() => done(false), stuckMs) })
    const reading = read(() => mine >= answered).catch(() => false).then((ok) => { if (ok) answered = Math.max(answered, mine); return ok })
    const ok = await Promise.race([reading, tooLong])
    clearTimeout(stuck)
    fails = ok ? 0 : fails + 1
    if (!ok) retry = setTimeout(() => { if (live()) void load() }, retryDelay(fails))
  }
  const start = () => (running = once().finally(() => { running = null }))
  const load = (): Promise<void> => {
    if (!running) return start()
    next ??= running.then(() => { next = null; return start() })
    return next
  }
  return load
}

export const ROSTER_KEY = 'ghost.roster.v1'
export const ROUTINES_KEY = 'ghost.routines.v1'
export interface Roster { bots: Bot[]; sections: string[]; userName: string }

const parse = (text: string | null | undefined): Record<string, unknown> | null => {
  try {
    const data = JSON.parse(text || 'null')
    return data && typeof data === 'object' ? data : null
  } catch {
    return null
  }
}
const named = (x: unknown): x is { profile: string } => !!x && typeof (x as { profile?: unknown }).profile === 'string'
const strings = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])

export const packRoster = (roster: Roster) => JSON.stringify(roster)
/** The saved bots, or null when there are none or the copy is damaged. */
export function unpackRoster(text: string | null | undefined): Roster | null {
  const data = parse(text)
  const bots = (Array.isArray(data?.bots) ? data.bots : []).filter(named) as Bot[]
  return bots.length ? { bots, sections: strings(data!.sections), userName: typeof data!.userName === 'string' ? data!.userName : '' } : null
}

/** `hub`: the computer the list came from, so another one's routines are never shown. A run is over by the next start. */
export const packRoutines = (data: AllRoutines, hub: string) =>
  JSON.stringify({ hub, data: { ...data, routines: data.routines.map(({ running: _, ...row }) => row) } })
export function unpackRoutines(text: string | null | undefined, hub: string): AllRoutines | null {
  const saved = parse(text)
  const data = saved?.data as Partial<AllRoutines> | null | undefined
  if (saved?.hub !== hub || !data || !Array.isArray(data.routines)) return null
  return {
    routines: data.routines.filter((r) => named(r) && typeof r.id === 'string') as RoutineRow[], failed: strings(data.failed),
    offset: typeof data.offset === 'number' ? data.offset : 0, models: Array.isArray(data.models) ? data.models : [],
    own: data.own && typeof data.own === 'object' ? data.own : {},
  }
}

/** A bot whose routines could not be read this time keeps the ones it had. */
export const withKnown = (fresh: AllRoutines, old: AllRoutines | null): AllRoutines => (!old || !fresh.failed.length ? fresh
  : { ...fresh, routines: [...fresh.routines, ...old.routines.filter((r) => fresh.failed.includes(r.profile) && !fresh.routines.some((f) => f.profile === r.profile))] })
