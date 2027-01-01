/**
 * "About you" on both apps. The hub keeps two things: the page about you (knowledge page profile.md, one part per heading) and the short facts
 * every bot has in front of it, which a bot adds to when you tell it about yourself. They are shown apart (1 Jan 2027): mixed in one box,
 * old and doubled lines were hard to see. Nothing moves on the PC until you tap Save.
 */
export interface AboutPart { title: string; text: string }
export interface OwnerAbout {
  /** The page's own first line ("# ..."), kept as it is. */
  head: string
  parts: AboutPart[]
  facts: string[]
  max: number
}

type Rest = <T>(path: string, body?: unknown) => Promise<T>

const plain = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

/** The page in parts, one for each "## " heading. Text before the first heading becomes a part without a title. */
export function splitAbout(text: string): { head: string; parts: AboutPart[] } {
  const lines = text.replace(/\r\n/g, '\n').trim().split('\n')
  const head = /^#\s/.test(lines[0] ?? '') ? lines.shift()! : ''
  const parts: AboutPart[] = [{ title: '', text: '' }]
  for (const line of lines) {
    const title = /^##\s+(.+)$/.exec(line)?.[1]
    if (title) parts.push({ title: title.trim(), text: '' })
    else parts[parts.length - 1]!.text += `${line}\n`
  }
  return { head, parts: parts.map((p) => ({ ...p, text: p.text.trim() })).filter((p) => p.title || p.text) }
}

export function joinAbout(head: string, parts: AboutPart[]): string {
  const body = parts.filter((p) => p.title.trim() || p.text.trim())
    .map((p) => [p.title.trim() && `## ${p.title.trim()}`, p.text.trim()].filter(Boolean).join('\n')).join('\n\n')
  return body ? [head, body].filter(Boolean).join('\n\n') : ''
}

/** A fact said twice, or already on the page: one of them can go. Returns the positions of the later ones. */
export function doubledFacts(facts: string[], parts: AboutPart[]): number[] {
  const page = plain(parts.map((p) => p.text).join('\n'))
  const words = (s: string) => new Set(plain(s).replace(/[^\p{L}\p{N}@./ ]/gu, '').split(' ').map((w) => w.replace(/[.]+$/, '')).filter((w) => w.length > 2))
  const sets = facts.map(words)
  return facts.flatMap((f, i) => {
    if (plain(f).length > 12 && page.includes(plain(f).replace(/\.$/, ''))) return [i]
    const same = sets.slice(0, i).some((other) => {
      const mine = sets[i]!
      const shared = [...mine].filter((w) => other.has(w)).length
      return mine.size > 2 && shared / Math.min(mine.size, other.size || 1) >= 0.75
    })
    return same ? [i] : []
  })
}

/** Your list, plus what a bot added while the page was open. */
export function factsToSave(now: string[], shown: string[], edited: string[]): string[] {
  const seen = new Set([...shown, ...edited].map(plain))
  return [...edited.map((f) => f.trim()).filter(Boolean), ...now.filter((f) => !seen.has(plain(f)))]
}

/** Fails when either half can't be read, so a half-loaded page can never be saved over the other half. */
export async function loadAbout(rest: Rest): Promise<OwnerAbout> {
  const [p, f] = await Promise.all([
    rest<{ text?: string; max?: number }>('/api/owner-profile'),
    rest<{ facts?: string[] }>('/api/owner-facts'),
  ])
  return { ...splitAbout(p.text ?? ''), facts: f.facts ?? [], max: p.max || 40000 }
}

/** Writes only the half that changed. */
export async function saveAbout(rest: Rest, was: OwnerAbout, parts: AboutPart[], facts: string[]): Promise<OwnerAbout> {
  const text = joinAbout(was.head, parts)
  let page = { head: was.head, parts }
  if (text !== joinAbout(was.head, was.parts)) page = splitAbout((await rest<{ text?: string }>('/api/owner-profile', { text })).text ?? '')
  let kept = was.facts
  if (facts.join('\n') !== was.facts.join('\n')) {
    const now = (await rest<{ facts?: string[] }>('/api/owner-facts')).facts ?? []
    const next = factsToSave(now, was.facts, facts)
    kept = (await rest<{ facts?: string[] }>('/api/owner-facts', { facts: next })).facts ?? next
  }
  return { ...page, facts: kept, max: was.max }
}
