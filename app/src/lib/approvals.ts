/**
 * A bot's action waiting for Owner's OK (hub/groove_hub/approvals.py): the hub holds Hermes' approval request, gives
 * it a random id and sends every app an `approval` message; `approval-done` closes the card everywhere. The PC, web
 * and iPhone apps share these rules (the iPhone app imports them through @shared). No package imports here: the
 * app tests run this file directly in Node.
 */
export type ApprovalKind = 'send' | 'buy' | 'delete' | 'other'
export type ApprovalChoice = 'once' | 'session' | 'always' | 'deny' | 'change'

export interface PendingApproval {
  id: string
  profile: string
  /** Finishes "<Bot> wants to ...", e.g. "send or post in the browser". */
  action: string
  /** What will run, in plain words ("download … to …, then …"), when the guard said it. */
  step: string
  /** Owner's message the bot is working on, so the card says why it asks. */
  why: string
  /** The exact step (the command or page action), shortened by the hub. */
  detail: string
  /** Owner's own "Ask first" rule that matched, if any. */
  rule: string
  kind: ApprovalKind
  tool: string
  /** What "Allow in this chat" and "Always allow" cover, in plain words ('' = this one step only). */
  covers: string
  /** Seconds since 1970, as the hub sends it. */
  ts: number
  /** The bot's chat draws this ask as its own card, so the chat leaves this copy out. */
  inChat: boolean
  /** The Buyer's pay card (hub/groove_hub/buyer_pay.py): what the hub itself read on the checkout page. */
  checkout: Checkout | null
}

/** Everything on the pay card comes from the hub reading the page, never from the bot (KHA-133 step 4). */
export interface Checkout {
  site: string
  url: string
  total: string
  items: string[]
  button: string
  card: string
  /** A JPEG data URL of the checkout page. */
  shot: string
  address: string
  email: string
  phone: string
  /** The saved details used for the address and for the contact. */
  identity: string
  contact: string
  /** Every saved name, for Change. */
  choices: string[]
  /** Field → match | different | empty, from reading the form back. */
  fieldCheck: Record<string, string>
  limits: string
}

const strs = (v: unknown, max = 20) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max) : [])

export function checkoutFrom(raw: unknown): Checkout | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (!str(r.site) || !str(r.total)) return null
  const shot = str(r.shot)
  const checks: Record<string, string> = {}
  if (r.fieldCheck && typeof r.fieldCheck === 'object') {
    for (const [k, v] of Object.entries(r.fieldCheck as Record<string, unknown>)) if (typeof v === 'string') checks[k] = v
  }
  return {
    site: str(r.site), url: str(r.url), total: str(r.total), items: strs(r.items, 8), button: str(r.button),
    card: str(r.card), shot: shot.startsWith('data:image/jpeg;base64,') ? shot : '',
    address: str(r.address), email: str(r.email), phone: str(r.phone), identity: str(r.identity),
    contact: str(r.contact), choices: strs(r.choices), fieldCheck: checks, limits: str(r.limits),
  }
}

/** The form check in a line: "Address, email and phone on the page match your pick" or what differs. */
export function checkoutFieldLine(c: Pick<Checkout, 'fieldCheck'>): string {
  const rows = Object.entries(c.fieldCheck)
  if (!rows.length) return 'The address form isn\'t on this page: check the picture.'
  const off = rows.filter(([, v]) => v !== 'match').map(([k]) => k.replace(/_/g, ' '))
  return off.length ? `Not matching your pick: ${off.join(', ')}` : 'The address, email and phone on the page match your pick.'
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
    step: str(r.step).trim(), why: str(r.why).trim(),
    detail: str(r.detail), rule: str(r.rule), tool: str(r.tool), covers: str(r.covers).trim(),
    ts: typeof r.ts === 'number' && Number.isFinite(r.ts) ? r.ts : Date.now() / 1000,
    inChat: r.inChat === true,
    checkout: checkoutFrom(r.checkout),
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

/** The lines under the headline that say what will run and why: "It will download …" and "For your message: “…”". */
export function approvalReason(item: Pick<PendingApproval, 'step' | 'why'>): string[] {
  const lines: string[] = []
  if (item.step) lines.push(`It will ${item.step.replace(/\.$/, '')}.`)
  if (item.why) lines.push(`For your message: “${item.why}”`)
  return lines
}

/** The wider answers a question offers besides once and deny. Deleting is never allowed for good (hub guard.add_grant). */
export function widerChoices(covers: string): ('session' | 'always')[] {
  return !covers ? [] : covers.startsWith('deleting on ') ? ['session'] : ['session', 'always']
}

/** The line that says what a wider answer covers. */
export function coversLine(covers: string): string {
  if (!covers) return ''
  return covers.startsWith('deleting on ') ? `“Allow in this chat” covers ${covers}.` : `“Allow in this chat” and “Always allow” cover ${covers}. Payments still ask.`
}

const GUARD = /^Ghost Bot: \S+ wants to (.+?)(?: \(matched "[^"]*"\))?\.(?: Your rule: "[^"]*"\.)?$/s
const GUARD_LINE = /^(Step|For|Covers|Command): ?(.*)$/
const SYNTHETIC = /^<[^>]+> \(plugin approval rule\)$/

/** The guard's question split up. Since 13 Dec 2026 its first line ("Ghost Bot: <bot> wants to …") is followed by
 * "Step: …", "For: …" and "Command: …" lines (hub/groove_hub/guard.py `_ask`). */
export function guardQuestion(description: unknown): { action: string; step: string; why: string; covers: string; command: string } | null {
  const desc = typeof description === 'string' ? description.trim() : ''
  const [head, ...rest] = desc.split('\n')
  const found = GUARD.exec(head.trim())
  if (!found) return null
  const out = { action: found[1], step: '', why: '', covers: '', command: '' }
  let key = ''
  for (const line of rest) {
    const hit = GUARD_LINE.exec(line)
    if (hit) {
      key = hit[1]
      if (key === 'Step') out.step = hit[2].trim().replace(/\.$/, '')
      else if (key === 'For') out.why = hit[2].trim()
      else if (key === 'Covers') out.covers = hit[2].trim()
      else out.command = hit[2]
    } else if (key === 'Command') out.command += `\n${line}`
  }
  out.command = out.command.trim()
  return out
}

/** What the chat's own approval card shows: "Wants to delete files", what will run and for which message, instead
 * of Hermes' label "<terminal> (plugin approval rule)"; Hermes' own checks show the real command. */
export function approvalStep(command: unknown, description: unknown): string {
  const cmd = typeof command === 'string' ? command.trim() : ''
  const desc = typeof description === 'string' ? description.trim() : ''
  const guard = guardQuestion(desc)
  if (guard) return [`Wants to ${guard.action}`, ...approvalReason(guard), ...(guard.covers ? [coversLine(guard.covers)] : [])].join('\n')
  if (cmd && !SYNTHETIC.test(cmd)) return cmd
  return desc || 'Run a sensitive action'
}

/** The exact command behind a chat approval, for "Show the exact step" ('' when the card has none). */
export function approvalCommand(command: unknown, description: unknown): string {
  const cmd = typeof command === 'string' ? command.trim() : ''
  if (cmd && !SYNTHETIC.test(cmd)) return cmd
  return guardQuestion(description)?.command ?? ''
}

/** The chat card's buttons: a question of our guard offers the wider answers only when it says what they cover. */
export function approvalChoices(choices: unknown, description: unknown): string[] {
  const guard = guardQuestion(description)
  if (guard) return ['once', ...widerChoices(guard.covers), 'deny']
  return Array.isArray(choices) ? choices.map(String) : ['once', 'always', 'deny']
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
