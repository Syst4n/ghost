/**
 * Secure asks from Hermes (PC and iPhone): a bot needs a sign-in code, a login to save, the password manager's
 * master password, a key for a skill, or the computer's admin password. Hermes sends them as JSON-RPC requests
 * (method + id) through the hub; the card answers with result {value}. "" means skipped. What is typed goes
 * straight to Hermes on the PC; it never enters the chat, a model or a log.
 */
export interface SecureField { name: string; label: string; secret: boolean; numeric?: boolean; placeholder?: string; autoComplete?: string }

export interface SecureAsk {
  id: string
  profile: string
  method: string
  title: string
  detail: string
  fields: SecureField[]
  submit: string
  status: 'open' | 'sent' | 'skipped' | 'withdrawn'
  at: number
}

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** The card for one request, or null when Ghost Bot can't show that kind (the app then declines it). */
export function secureAsk(profile: string, frame: { id?: unknown; method?: unknown; params?: Record<string, unknown> }): SecureAsk | null {
  const id = frame.id === undefined || frame.id === null ? '' : String(frame.id)
  const p = frame.params ?? {}
  const base = { id, profile, method: String(frame.method ?? ''), status: 'open' as const, at: Date.now() }
  if (!id) return null
  switch (base.method.replace(/\.request$/, '')) {
    case 'vault.code': {
      const site = s(p.site)
      return { ...base, title: site ? `Code for ${site}` : 'Sign-in code', detail: s(p.hint) || 'Type the code you got by text, email or your authenticator app.',
        fields: [{ name: 'value', label: 'Code', secret: false, numeric: true, placeholder: '123456', autoComplete: 'one-time-code' }], submit: 'Send code' }
    }
    case 'vault.save_login': {
      const site = s(p.site) || s(p.origin)
      return { ...base, title: `Save a login${site ? ` for ${site}` : ''}`, detail: `Saved in the vault on your PC${s(p.origin) ? ` for ${s(p.origin)} only` : ''}. The bot never sees the password.`,
        fields: [
          { name: 'identifier', label: 'Email, phone or username', secret: false, autoComplete: 'username' },
          { name: 'password', label: 'Password', secret: true, autoComplete: 'current-password' },
        ], submit: 'Save login' }
    }
    case 'vault.unlock_prompt':
      return { ...base, title: `Unlock ${s(p.display_name) || 'the password manager'}`, detail: 'Used once to unlock it on your PC. Not saved.',
        fields: [{ name: 'value', label: 'Master password', secret: true, autoComplete: 'current-password' }], submit: 'Unlock' }
    case 'secret':
      return { ...base, title: s(p.env_var) ? `Key needed: ${s(p.env_var)}` : 'Key needed', detail: s(p.prompt) || 'A skill needs this to work. Saved on your PC.',
        fields: [{ name: 'value', label: 'Value', secret: true }], submit: 'Save' }
    case 'sudo':
      return { ...base, title: 'Admin password needed', detail: s(p.command) ? `To run: ${s(p.command)}` : 'A command needs the computer\'s admin password. Used once, not saved.',
        fields: [{ name: 'value', label: 'Password', secret: true, autoComplete: 'current-password' }], submit: 'Send' }
    default:
      return null
  }
}

/** The answer Hermes expects for the typed values. */
export function secureValue(ask: SecureAsk, values: Record<string, string>): string {
  if (ask.method === 'vault.save_login') return JSON.stringify({ identifier: (values.identifier ?? '').trim(), password: values.password ?? '' })
  if (ask.method === 'vault.code') return (values.value ?? '').replace(/\s+/g, '')
  return values.value ?? ''
}

export const secureReady = (ask: SecureAsk, values: Record<string, string>) => ask.fields.every((f) => (values[f.name] ?? '').trim().length > 0)

/** A reply frame: the value, or "" to skip. */
export const secureReply = (id: string, value: string) => ({ jsonrpc: '2.0', id, result: { value } })

/** Hermes' "no window shows this chat" answer, for asks Ghost Bot can't show. */
export const secureDecline = (id: unknown) => ({ jsonrpc: '2.0', id, error: { code: 4404, message: 'Ghost Bot can not show this request' } })

/**
 * A bot asked Owner to sign in to a connector (botctl signin): the link opens the service's own sign-in page.
 * kind "takeover" (botctl takeover): the bot wants him to drive its browser himself for a step (see takeover.ts).
 */
export interface SignInCard {
  id: string; kind?: 'signin' | 'takeover' | 'save-login' | 'pay' | 'login' | 'code' | 'vault-add'; mode?: 'browser' | 'desktop'; profile: string; slug: string; url: string
  site?: string; operation?: string | null; reason?: string; at: number; done?: boolean | 'done' | 'skipped' | 'google'
  /** During a hand-off: the asking bot's chat, where Owner is looking, shows the card too (KHA-63). */
  shownIn?: string
  /** The chat that raised the card (KHA-147): "profile" or "profile~threadId". Missing on older cards. */
  chat?: string
  /** kind "pay" (botctl pay): the saved card's label, and the vault handle the bot got after Allow. */
  label?: string; handle?: string
  /** Under Owner's automatic limit (AED 200 / USD 50): allowed without a tap. */
  auto?: boolean
  /** kind "login" (botctl login): which fields were typed into the page, and whether the login was saved to the vault. */
  filled?: string[]; saved?: boolean
  /** Why the login could not be saved to the Vault, when he asked for that. */
  notSaved?: string
  /** kind "vault-add" (botctl ask-login / ask-card): what the bot needs saved. `label` is the saved item's name after. */
  want?: 'login' | 'card'
  /** Profiles whose vault did not accept this item. Contains no form values. */
  unavailable?: string[]
}

/** What the bot is told after Owner answers its "Use your card on <site>?" card. */
export const payAllowed = (card: SignInCard) =>
  `Allowed: use my card on ${card.site} for ${card.reason}. Run botctl fill-card --site ${card.site} on the checkout page (not the browser vault tool), press pay once and tell me the result.`
/** What the bot is told after Owner fills (or skips) its sign-in card. The login itself never goes in the chat. */
export const LOGIN_DONE = (card: SignInCard) => card.filled && !card.filled.includes('password')
  ? `I sent my login for ${card.site ?? 'the sign-in page'}, but only the user name was typed on the page, not the password. ${card.saved
    ? `The login is saved in the Vault: when the page asks for the password, run botctl login --site ${card.site ?? '<site>'} and it is typed for you.`
    : 'When the page asks for the password, ask me again with botctl login.'} If that doesn't work, send me a take-over card.`
  : `I typed my login into ${card.site ?? 'the sign-in page'} for you and it was sent. Check the page and carry on. If it asks for a code sent to me, use botctl code; for anything else, send me a take-over card for that step.`
/** Before sending: what is missing, or "". Saving needs both; without saving one field may be enough. */
export const loginMissing = (user: string, pass: string, save: boolean) =>
  !user.trim() && !pass ? 'Enter your user name and password.'
    : save && !pass ? 'Type the password too, so it can be saved. To send only this, turn off saving.'
      : save && !user.trim() ? 'Type the user name too, so it can be saved. To send only this, turn off saving.' : ''
/** The answered sign-in card, in the words both apps show: what really happened on the page and with the Vault. */
export function loginResult(card: SignInCard, site: string, name: string): { title: string; detail: string } {
  const all = !card.filled || card.filled.includes('password')
  const kept = card.saved ? ' Saved to your Vault for next time.' : card.notSaved ? ` Not saved to your Vault: ${card.notSaved.replace(/\.$/, '')}.` : ''
  return all ? { title: `Login sent to ${site}`, detail: `${name} carries on.${kept}` }
    : { title: `Only the user name was typed on ${site}`, detail: `The page did not take the password yet. ${name} looks at it now.${kept}` }
}
/** What the bot is told after Owner types (or skips) a code on its code card (botctl code). The code never goes in the chat. */
export const CODE_DONE = (card: SignInCard) =>
  `I typed the code into ${card.site ?? 'the page'} for you and it was sent. Check the page and carry on.`
/** What the bot is told after Owner fills its "Add to your Vault" card (botctl ask-login / ask-card). Only the name. */
export const VAULT_ADDED = (card: SignInCard) => card.want === 'card'
  ? `I added my card "${card.label ?? 'card'}" to the Vault. Carry on: at the checkout use botctl pay as usual.`
  : `I saved my login for ${card.site ?? 'that site'} in the Vault. Carry on: on its sign-in page run botctl login --site ${card.site ?? '<site>'}.`
export const VAULT_ADD_SKIPPED = 'Not now: I did not add it to the Vault. Carry on without it and tell me what you could not do.'
export const CODE_SKIPPED = 'Skip the code for now. Leave the page as it is and tell me what is left.'
export const LOGIN_SKIPPED = 'Skip the sign-in for now. Carry on without it and tell me what you could not do.'
export const PAY_DENIED = 'Not now: do not pay. Leave the order as it is and tell me what is left.'

/** Wait for the hub before closing the form or telling the requester the item's ready. */
export async function answerVaultRequest(
  card: SignInCard,
  values: Record<string, string> | null,
  post: (body: { id: string; values?: Record<string, string>; skip?: true }) =>
    Promise<{ ok?: boolean; done?: 'done' | 'skipped'; error?: string; label?: string; saved?: string[]; unavailable?: string[] }>,
) {
  const result = await post(values === null ? { id: card.id, skip: true } : { id: card.id, values })
  if (result.error) throw new Error(result.error)
  if (!result.ok || result.done !== (values === null ? 'skipped' : 'done')) {
    throw new Error('Your PC did not confirm the Vault request. Try again.')
  }
  const unavailable = result.unavailable ?? (result.saved && !result.saved.includes(card.profile) ? [card.profile] : undefined)
  const updated: SignInCard = values === null ? { ...card, done: 'skipped' }
    : { ...card, done: 'done', saved: true, label: result.label, unavailable }
  const message = values === null ? VAULT_ADD_SKIPPED
    : unavailable?.includes(card.profile) ? undefined : VAULT_ADDED(updated)
  return { updated, message }
}

/** A card update from the hub (answered on another device) replaces the copy we have. */
export const upsertSignIn = (cards: SignInCard[], card: SignInCard) =>
  cards.some((c) => c.id === card.id) ? cards.map((c) => (c.id === card.id ? { ...c, ...card } : c)) : [...cards.slice(-19), card]

export const connectorName = (slug: string) =>
  ({ gmail: 'Gmail', github: 'GitHub', googledrive: 'Google Drive', googlecalendar: 'Google Calendar', notion: 'Notion', slack: 'Slack', outlook: 'Outlook' } as Record<string, string>)[slug] ??
  slug.replace(/[-_.]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

/** Hermes' answer for the sign-in: connected, still waiting, or failed. */
export type SignInState = 'waiting' | 'connected' | 'failed'
export const signInState = (r: { settled?: boolean; state?: string }): SignInState =>
  /connected|active|ok|success/i.test(r.state ?? '') ? 'connected' : /fail|error|denied|expired/i.test(r.state ?? '') ? 'failed' : r.settled ? 'connected' : 'waiting'


const isThread = (key: string) => key.includes('~')

/** Where the answer to a card goes: the chat that raised it, or the bot's main chat when that is unknown or the thread
 *  is gone (KHA-147). `load` refreshes the app's thread list, for a thread started on another device. */
export async function cardAnswerChat(card: Pick<SignInCard, 'profile' | 'chat'>, exists: (key: string) => boolean, load: () => Promise<void>): Promise<string> {
  if (!card.chat) return card.profile
  if (isThread(card.chat) && !exists(card.chat)) await load()
  return !isThread(card.chat) || exists(card.chat) ? card.chat : card.profile
}

/** A card shows in the chat that raised it. Without one, or when its thread is gone, it shows by bot, as before. */
function showsIn(card: SignInCard, chatKey: string, profile: string, exists: (key: string) => boolean): boolean {
  if (card.chat === chatKey) return true
  if (card.chat && (isThread(chatKey) || (isThread(card.chat) && exists(card.chat)))) return false
  return card.profile === profile || card.shownIn === profile
}

export type SignInRow = { kind: 'signin'; id: string; card: SignInCard; ts: number }

/** Cards use their creation time, not the time they were dismissed or fetched. */
export function placeSignIns<T extends { kind: string }>(
  rows: T[], cards: SignInCard[], profile: string, chatKey = profile, threadExists: (key: string) => boolean = () => false,
): (T | SignInRow)[] {
  const timeline: (T | SignInRow)[] = rows.slice()
  const now = Date.now()
  const inChat = cards.filter((card) => showsIn(card, chatKey, profile, threadExists) && now - card.at < 86_400_000)
  for (const card of inChat.sort((a, b) => a.at - b.at)) {
    const ts = card.at / 1000
    const next = timeline.findIndex((row) => {
      // A later user message starts a different turn. Keep the card ahead of its reply.
      return (row.kind === 'user' || row.kind === 'assistant' || row.kind === 'incoming') &&
        'ts' in row && typeof row.ts === 'number' && row.ts > ts
    })
    timeline.splice(next === -1 ? timeline.length : next, 0, { kind: 'signin', id: `signin-${card.id}`, card, ts })
  }
  return timeline
}
