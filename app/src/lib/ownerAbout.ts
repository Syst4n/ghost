/**
 * "About you" in one box. The hub keeps two things: the profile you paste (knowledge page profile.md) and the short
 * facts every bot's notes carry, which a bot adds to with `botctl remember`. Both apps used to edit them on two
 * screens. Now one text holds both: saving writes it as the profile, and a fact stays in the bots' notes for as long
 * as its words are still in the text. Nothing moves on the PC until you tap Save.
 */
export interface OwnerAbout {
  text: string
  /** The facts that were shown. A bot may add one while the box is open; that one must survive the save. */
  facts: string[]
  max: number
}

type Rest = <T>(path: string, body?: unknown) => Promise<T>

const plain = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

/** The profile, then any saved fact it doesn't already say. */
export function mergeAbout(profile: string, facts: string[]): string {
  const text = profile.trim()
  const said = plain(text)
  const extra = facts.filter((f) => !said.includes(plain(f))).map((f) => `- ${f}`)
  return [text, extra.join('\n')].filter(Boolean).join('\n\n')
}

/** What the fact list becomes: a fact you were shown and then removed or reworded is dropped, the rest stay. */
export function keptFacts(now: string[], shown: string[], text: string): string[] {
  const said = plain(text)
  const seen = new Set(shown.map(plain))
  return now.filter((f) => !seen.has(plain(f)) || said.includes(plain(f)))
}

/** Fails when either half can't be read, so a half-loaded box can never be saved over the other half. */
export async function loadAbout(rest: Rest): Promise<OwnerAbout> {
  const [p, f] = await Promise.all([
    rest<{ text?: string; max?: number }>('/api/owner-profile'),
    rest<{ facts?: string[] }>('/api/owner-facts'),
  ])
  const facts = f.facts ?? []
  return { text: mergeAbout(p.text ?? '', facts), facts, max: p.max || 40000 }
}

export async function saveAbout(rest: Rest, text: string, shown: string[]): Promise<OwnerAbout> {
  // The profile first: once it is written it holds every word, so a failure after it loses nothing.
  const saved = await rest<{ text?: string; max?: number }>('/api/owner-profile', { text })
  const now = (await rest<{ facts?: string[] }>('/api/owner-facts')).facts ?? []
  let facts = keptFacts(now, shown, text)
  if (facts.length !== now.length) facts = (await rest<{ facts?: string[] }>('/api/owner-facts', { facts })).facts ?? facts
  return { text: mergeAbout(saved.text ?? '', facts), facts, max: saved.max || 40000 }
}
