/**
 * What a bot may do without asking, shared by Settings > Permissions and a bot's Abilities on the PC, the web and the
 * iPhone (1 Jan 2027). Two settings, each from asking most to asking least:
 * - acting: sending, posting, confirming and deleting (the hub's guard, hub/groove_hub/guard.py). "Action guard" and
 *   "Sending, buying, deleting" were two switches for this one thing.
 * - computer: commands and steps on the computer (Hermes' approval mode).
 * Plus the yeses that count for longer than one step, which can be taken back here.
 */
export type Acting = 'ask' | 'allow' | 'block' | 'off'
export type ComputerMode = 'manual' | 'smart' | 'off'
export interface Grant { covers: string; scope: string; at: number; by: string }
export interface BotPermissions { profile: string; acting: Acting; computer: ComputerMode; grants: Grant[] }

export const ACTING: { value: Acting; label: string; hint: string }[] = [
  { value: 'ask', label: 'Ask first', hint: 'Shows a card before it sends, posts, buys or deletes. One yes can cover the whole chat or count for good.' },
  { value: 'allow', label: 'Allow', hint: 'Sends, posts, buys and deletes without asking. A card from the Vault still follows its limits.' },
  { value: 'block', label: 'Never', hint: 'May not send, post, buy or delete at all.' },
  { value: 'off', label: 'No checks', hint: 'The guard is off for this bot: nothing is checked, not even payments. Not recommended.' },
]
export const COMPUTER: { value: ComputerMode; label: string; hint: string }[] = [
  { value: 'manual', label: 'Ask every time', hint: 'Asks before each command or computer step.' },
  { value: 'smart', label: 'Ask for risky steps', hint: 'Routine steps run on their own; risky ones ask you first.' },
  { value: 'off', label: 'Work on its own', hint: 'Runs commands, uses the computer and sends without cards. Paying and Ghost Bot\u2019s own safety settings still need you.' },
]

/** A bot's permissions from the hub's answer (/api/permissions row, or /api/abilities). */
export function permissionsFrom(raw: unknown): BotPermissions | null {
  const r = (raw ?? {}) as { profile?: unknown; settings?: { actions?: unknown }; guard?: unknown; computer?: unknown; approvals?: { mode?: unknown }; grants?: unknown }
  if (typeof r.profile !== 'string' || !r.profile) return null
  const on = typeof r.guard === 'object' && r.guard ? (r.guard as { installed?: unknown }).installed === true : r.guard === true
  const actions = r.settings?.actions
  const mode = r.computer ?? r.approvals?.mode
  return {
    profile: r.profile,
    acting: !on ? 'off' : actions === 'allow' || actions === 'block' ? actions : 'ask',
    computer: mode === 'manual' || mode === 'off' ? mode : 'smart',
    grants: Array.isArray(r.grants) ? r.grants.filter((g): g is Grant => typeof g?.covers === 'string') : [],
  }
}

/** What to send to /api/abilities for a new "acting" choice. */
export function actingPatch(next: Acting, now: Acting): Record<string, unknown> {
  if (next === 'off') return { guard: false }
  return { ...(now === 'off' ? { guard: true } : {}), settings: { actions: next } }
}

/** One or two words for a list: how much this bot does by itself. */
export function permissionSummary(p: Pick<BotPermissions, 'acting' | 'computer'>): { text: string; level: 'ask' | 'auto' | 'block' } {
  if (p.acting === 'block' && p.computer !== 'off') return { text: 'Never acts', level: 'block' }
  if (p.computer === 'off') return { text: 'Works on its own', level: 'auto' }
  if (p.acting === 'allow' || p.acting === 'off') return { text: 'Acts without asking', level: 'auto' }
  return p.computer === 'manual' ? { text: 'Asks every time', level: 'ask' } : { text: 'Asks first', level: 'ask' }
}

export function grantLine(g: Grant): string {
  return `${g.covers.charAt(0).toUpperCase()}${g.covers.slice(1)}`
}
export function grantScope(g: Grant): string {
  return g.scope === 'always' ? 'Always' : 'In one chat, up to 12 hours'
}
