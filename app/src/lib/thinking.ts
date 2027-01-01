/** How hard a bot thinks before answering (PC and iPhone). The hub saves it per bot; models that can't think ignore it. */
import type { Bot, ModelProvider, ModelRef, ModelTier, ThinkingLevel } from '../types'

export const THINKING_LEVELS: { id: ThinkingLevel; label: string; hint: string }[] = [
  { id: 'auto', label: 'Auto', hint: 'Picks for each message: none for small talk, more for hard tasks. Routines keep the saved level.' },
  { id: 'off', label: 'Off', hint: 'Answers straight away. Cheapest and fastest.' },
  { id: 'low', label: 'Low', hint: 'A little thinking for everyday tasks.' },
  { id: 'medium', label: 'Medium', hint: 'Balanced. Most models use this by default.' },
  { id: 'high', label: 'High', hint: 'Thinks long for hard problems. Slower and uses more of your plan.' },
  { id: 'xhigh', label: 'Extra High', hint: 'Thinks longest. Slowest, and uses the most of your plan.' },
]

export function thinkingLevel(bot: Bot, tier?: ModelTier): ThinkingLevel | undefined {
  const saved = (tier && bot.tierThinking?.[tier]) || bot.thinking
  return THINKING_LEVELS.find(({ id }) => id === saved)?.id
}

/** The stops of the thinking slider, from fastest to smartest. Auto isn't one: it picks a stop for each message. */
export const THINKING_STOPS = THINKING_LEVELS.filter((l) => l.id !== 'auto')
const WITHOUT_EXTRA = THINKING_STOPS.filter((l) => l.id !== 'xhigh')

/** The stops this model has: Extra High only for a model that has it (Owner, 1 Jan 2027). A hub that doesn't say shows all. */
export function stopsFor(providers: ModelProvider[], ref: ModelRef): typeof THINKING_STOPS {
  const p = providers.find((x) => x.slug === ref.provider)
  if (!providers.length || (p && !p.extraHigh)) return THINKING_STOPS
  return p?.extraHigh?.includes(ref.model ?? '') ? THINKING_STOPS : WITHOUT_EXTRA
}

/** Where a level stands. Extra High on a model without it is that model's highest, which is what it then uses. */
export function stopOf(level: ThinkingLevel | undefined, stops = THINKING_STOPS): number {
  return level === 'xhigh' ? stops.length - 1 : stops.findIndex((l) => l.id === level)
}

/** A bot with another level, for its one model or for its fast or deep one. */
export const withThinking = (b: Bot, level: ThinkingLevel | undefined, tier?: ModelTier): Bot =>
  (tier ? { ...b, tierThinking: { ...b.tierThinking, [tier]: level } } : { ...b, thinking: level })

type Save = { profile: string; tier?: ModelTier; level: ThinkingLevel; done: (note: string) => void; fail: (e: unknown) => void }

/** Shows a new level at once and saves it behind it (Owner: the slider must move smoothly "even if the change is saved later").
 *  Saves of one bot go one after another; of levels picked meanwhile only the last is sent. A refused one goes back to what was saved. */
export function thinkingSaver(show: (profile: string, change: (b: Bot) => Bot) => void, now: (profile: string) => Bot | undefined,
  send: (profile: string, level: string, tier?: ModelTier) => Promise<{ note: string; level: ThinkingLevel }>) {
  const lines = new Map<string, { next: Save | null; running: boolean; saved: ThinkingLevel | undefined }>()
  const run = async (key: string) => {
    const line = lines.get(key)!
    line.running = true
    while (line.next) {
      const job = line.next
      line.next = null
      try {
        const res = await send(job.profile, job.level, job.tier)
        line.saved = res.level
        if (!line.next) show(job.profile, (b) => withThinking(b, res.level, job.tier))
        job.done(res.note)
      } catch (e) {
        if (!line.next) show(job.profile, (b) => withThinking(b, line.saved, job.tier))
        job.fail(e)
      }
    }
    lines.delete(key)
  }
  return (profile: string, level: ThinkingLevel, tier?: ModelTier) => new Promise<string>((done, fail) => {
    const key = `${profile}|${tier ?? ''}`
    let line = lines.get(key)
    if (!line) {
      const b = now(profile)
      lines.set(key, line = { next: null, running: false, saved: (tier ? b?.tierThinking?.[tier] : b?.thinking) as ThinkingLevel | undefined })
    }
    line.next?.done('')
    line.next = { profile, tier, level, done, fail }
    show(profile, (b) => withThinking(b, level, tier))
    if (!line.running) void run(key)
  })
}
