/** A bot's skills in groups people can read: what it learned or was given first, then what came with Hermes, by purpose (PC and iPhone). */
import type { Skill } from '../types'

const TITLES: Record<string, string> = {
  apple: 'Apple apps', 'autonomous-ai-agents': 'Other AI helpers', creative: 'Design and writing', 'data-science': 'Data', devops: 'Servers', diagramming: 'Design and writing',
  email: 'Email', gaming: 'Games', gifs: 'Pictures, music and video', github: 'Coding', mcp: 'Connections', media: 'Pictures, music and video', mlops: 'AI models',
  'note-taking': 'Notes', productivity: 'Documents and daily work', research: 'Research', 'smart-home': 'Home', home: 'Home', 'social-media': 'Social media',
  'software-development': 'Coding', web: 'Web pages', domain: 'Web pages', 'red-teaming': 'Security tests',
}
export interface SkillGroup { id: string; title: string; note?: string; own: boolean; skills: Skill[] }

/** "document-to-action-items" -> "Document to action items". A name somebody wrote with spaces or capitals stays. */
export function skillTitle(name: string): string {
  if (/[A-Z ]/.test(name)) return name
  const words = name.replace(/[-_]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function groupSkills(skills: Skill[], botName: string, query = ''): SkillGroup[] {
  const q = query.trim().toLowerCase()
  const hits = skills.filter((s) => !q || `${s.name} ${skillTitle(s.name)} ${s.description} ${s.category}`.toLowerCase().includes(q))
  const groups = new Map<string, SkillGroup>()
  const put = (id: string, title: string, own: boolean, skill: Skill, note?: string) => {
    const g = groups.get(id) ?? { id, title, note, own, skills: [] }
    g.skills.push(skill)
    groups.set(id, g)
  }
  for (const s of hits) {
    if (s.source !== 'bot') put('shared', 'Shared by every bot', true, s, 'One copy for the whole team.')
    else if (!s.builtin) put('own', `${botName}'s own`, true, s, `Learned from your chats, or added when you asked.`)
    else { const title = TITLES[s.category] ?? 'Other'; put(`in:${title}`, title, false, s) }
  }
  const rank = (g: SkillGroup) => (g.id === 'own' ? 0 : g.id === 'shared' ? 1 : g.title === 'Other' ? 3 : 2)
  for (const g of groups.values()) g.skills.sort((a, b) => skillTitle(a.name).localeCompare(skillTitle(b.name)))
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title))
}
export const skillOn = (s: Skill) => s.on !== false
/** "12 skills, 3 off" */
export function skillCount(skills: Skill[]): string {
  const off = skills.filter((s) => !skillOn(s)).length
  return `${skills.length} ${skills.length === 1 ? 'skill' : 'skills'}${off ? `, ${off} off` : ''}`
}
