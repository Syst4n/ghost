/**
 * A bot's action waiting for Owner's OK (hub/groove_hub/approvals.py): the hub holds Hermes' approval request, gives
 * it a random id and sends every app an `approval` message; `approval-done` closes the card everywhere. The PC, web
 * and iPhone apps share these rules (the iPhone app imports them through @shared). No package imports here: the
 * app tests run this file directly in Node.
 */
export type ApprovalKind = 'send' | 'buy' | 'delete' | 'other'
export type ApprovalChoice = 'once' | 'deny'

export interface PendingApproval {
  id: string
  profile: string
  /** Finishes "<Bot> wants to ...", e.g. "send or post in the browser". */
  action: string
  /** The exact step (the command or page action), shortened by the hub. */
  detail: string
  /** Owner's own "Ask first" rule that matched, if any. */
  rule: string
  kind: ApprovalKind
  tool: string
  /** Seconds since 1970, as the hub sends it. */
  ts: number
  /** The bot's chat draws this ask as its own card, so the chat leaves this copy out. */
  inChat: boolean
}

const KINDS: ApprovalKind[] = ['send', 'buy', 'delete', 'other']
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** A hub `approval` payload checked field by field, or null when it isn't one. */
export function approvalFrom(raw: unknown): PendingApproval | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = str(r.id)
  const profile = str(r.profile)
  if (!id || !profile) return null
  const kind = KINDS.includes(r.kind as ApprovalKind) ? (r.kind as ApprovalKind) : 'other'
  return {
    id, profile, kind,
    action: str(r.action).trim() || 'take an action that needs your OK',
    detail: str(r.detail), rule: str(r.rule), tool: str(r.tool),
    ts: typeof r.ts === 'number' && Number.isFinite(r.ts) ? r.ts : Date.now() / 1000,
    inChat: r.inChat === true,
  }
}

/** The list with this approval added once, oldest first. */
export function withApproval(list: PendingApproval[], item: PendingApproval): PendingApproval[] {
  return [...list.filter((a) => a.id !== item.id), item].sort((a, b) => a.ts - b.ts)
}

export function withoutApproval(list: PendingApproval[], id: string): PendingApproval[] {
  return list.filter((a) => a.id !== id)
}

/** The card's first line: "Chef wants to send or post in the browser". */
export function approvalHeadline(botName: string, item: Pick<PendingApproval, 'action'>): string {
  return `${botName || 'A bot'} wants to ${item.action}`
}

const GUARD = /^Ghost Bot: \S+ wants to (.+?)(?: \(matched "[^"]*"\))?\.(?: Your rule: "[^"]*"\.)?$/s
const SYNTHETIC = /^<[^>]+> \(plugin approval rule\)$/

/** What the chat's own approval card shows: the real step, or "Wants to delete files" instead of Hermes' label
 * "<terminal> (plugin approval rule)". */
export function approvalStep(command: unknown, description: unknown): string {
  const cmd = typeof command === 'string' ? command.trim() : ''
  const desc = typeof description === 'string' ? description.trim() : ''
  if (cmd && !SYNTHETIC.test(cmd)) return cmd
  const guard = GUARD.exec(desc)
  if (guard) return `Wants to ${guard[1]}`
  return desc || 'Run a sensitive action'
}

/** A short word for the card's badge. */
export function approvalBadge(kind: ApprovalKind): string {
  return kind === 'send' ? 'Send' : kind === 'buy' ? 'Pay' : kind === 'delete' ? 'Delete' : 'Action'
}

/** How long it has waited, in a few words. */
export function approvalAge(ts: number, now = Date.now() / 1000): string {
  const s = Math.max(0, now - ts)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

/** What the hub said when an answer failed: 410 means the request already ended (answered elsewhere or timed out). */
export const approvalGone = (code: unknown) => code === 410
