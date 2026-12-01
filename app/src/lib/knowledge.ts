/** The shared knowledge pages every bot reads (GET /api/knowledge), shown read only in the memory view. */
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
