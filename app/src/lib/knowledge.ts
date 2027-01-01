/** The shared knowledge pages every bot reads (GET /api/knowledge), in groups (PC and iPhone). */
export interface KnowledgePage { name: string; title: string; lines: number; updated: number; path: string }

/** When a page last changed, in words: "today 14:05", "yesterday", "3 Nov". */
export function changedAt(seconds: number): string {
  const d = new Date(seconds * 1000)
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000)
  if (days <= 0) return `today ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  if (days === 1) return 'yesterday'
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

export const pageDetail = (p: KnowledgePage) => `${p.lines === 1 ? '1 line' : `${p.lines} lines`} · changed ${changedAt(p.updated)}`

export interface KnowledgeGroup { id: string; title: string; note: string; pages: KnowledgePage[] }
const WORK = ['work.md', 'projects.md']
const TEAM = ['bot-team.md', 'team-changes.md']
/** Not listed: the map the hub writes itself, and the page that is About you. */
const ELSEWHERE = ['index.md', 'profile.md']

/** Your life, your work, the team, then what each bot learned. Pages with nothing on them come last, in their own group. */
export function groupPages(pages: KnowledgePage[], query = ''): KnowledgeGroup[] {
  const q = query.trim().toLowerCase()
  const groups: KnowledgeGroup[] = [
    { id: 'life', title: 'Your life', note: 'Every bot can look these up.', pages: [] },
    { id: 'work', title: 'Work and projects', note: 'Every bot can look these up.', pages: [] },
    { id: 'team', title: 'The team', note: 'Which bot owns which job, and what changed.', pages: [] },
    { id: 'bots', title: 'What each bot learned', note: 'Habits and wishes from its own chats. Only that bot reads them.', pages: [] },
    { id: 'empty', title: 'Still empty', note: 'Bots fill these when something comes up.', pages: [] },
  ]
  const of = (p: KnowledgePage) => (TEAM.includes(p.name) ? 'team' : !p.lines ? 'empty' : p.name.startsWith('bot-') ? 'bots' : WORK.includes(p.name) ? 'work' : 'life')
  for (const p of pages) {
    if (ELSEWHERE.includes(p.name) || (q && !`${p.title} ${p.name}`.toLowerCase().includes(q))) continue
    groups.find((g) => g.id === of(p))!.pages.push({ ...p, title: p.title.replace(/^What (.+) has learned$/, '$1') })
  }
  for (const g of groups) g.pages.sort((a, b) => a.title.localeCompare(b.title))
  return groups.filter((g) => g.pages.length)
}

/** Lines you might want in your instructions for every bot, one tap each. */
export const RULE_IDEAS = [
  'Lead with the answer, then the details that change something.',
  'Say what you checked and what you only think.',
  'Ask one question at a time, and only when the answer changes the result.',
  'Keep answers short unless I ask for more.',
  'Use 24-hour times.',
]
