// The guided New bot screen (KHA-156): the job card the hub writes, as text the owner can edit, and back.
import { describeWhen } from './routines'

export interface MakerSchedule { id?: string; title: string; cron: string; what: string }
export interface MakerCard {
  name: string; role: string; group: string; owns: string[]; never: string[]; hands_to: Record<string, string>
  examples: string[]; persona: string; schedule: MakerSchedule[]
}
export interface MakerQuestion { ask: string; options: string[]; guess: string }
export interface MakerMessage { bot: string; name: string; text: string }
export interface MakerTest { reaches: number; of: number; takes: MakerMessage[]; dropped: MakerMessage[] }
export interface MakerResult { card: MakerCard; test: MakerTest | null; notes: string[]; questions?: MakerQuestion[]; problems?: string[] }
export interface MakerCovered { profile: string; name: string; job: string }

/** What the owner edits: one item per line. */
export interface CardDraft { name: string; role: string; group: string; owns: string; never: string; examples: string; persona: string; on: boolean[] }

const lines = (text: string) => text.split('\n').map((line) => line.replace(/^\s*[-•*]\s+/, '').trim()).filter(Boolean)

/** A card as editable text. Schedules start switched on: they are shown, and Create is the owner's OK for them. */
export function toDraft(card: MakerCard): CardDraft {
  return { name: card.name, role: card.role, group: card.group, owns: card.owns.join('\n'), never: card.never.join('\n'),
    examples: card.examples.join('\n'), persona: card.persona, on: card.schedule.map(() => true) }
}

export function fromDraft(card: MakerCard, draft: CardDraft): MakerCard {
  return { ...card, name: draft.name.trim(), role: draft.role.trim(), group: draft.group, owns: lines(draft.owns), never: lines(draft.never),
    examples: lines(draft.examples), persona: draft.persona.trim(), schedule: card.schedule.filter((_, i) => draft.on[i]) }
}

/** Did an edit change which messages the bot gets? Only then the other bots have to be tested again. */
export function needsCheck(tested: MakerCard, now: MakerCard): boolean {
  const key = (c: MakerCard) => JSON.stringify([c.name, c.group, c.owns, c.examples])
  return key(tested) !== key(now)
}

/** The answers, or null when they are all what the card was already written with. */
export function newAnswers(questions: MakerQuestion[], picked: string[]): { ask: string; answer: string }[] | null {
  const same = questions.every((q, i) => (picked[i] ?? q.guess) === q.guess)
  return same ? null : questions.map((q, i) => ({ ask: q.ask, answer: picked[i] ?? q.guess }))
}

/** What the test against the other bots showed, in plain words. Empty: all is well. */
export function testLines(test: MakerTest | null): string[] {
  if (!test) return ['The check against your other bots could not run just now. You can still create the bot.']
  const quote = (list: MakerMessage[]) => list.map((m) => `“${m.text}” (${m.name})`).join(', ')
  return [
    ...(test.takes.length ? [`These messages go to another bot today and may now come to this one: ${quote(test.takes)}.`] : []),
    ...(test.dropped.length ? [`These still go to another bot, because it gets very similar ones: ${quote(test.dropped)}.`] : []),
    ...(test.of > 0 && test.reaches * 2 < test.of ? ['Sauron is not sure yet about messages for this bot. More example messages help, or name the bot with @.'] : []),
  ]
}

export const scheduleLine = (s: MakerSchedule) => `${s.title} · ${describeWhen(s.cron)}`
