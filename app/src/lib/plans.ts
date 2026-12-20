/**
 * Model subscriptions in Settings on the PC, the web and the iPhone (20 Dec 2026): ChatGPT, Gemini (Google AI Ultra)
 * and, only when the hub turns it on, Claude Pro/Max. The hub drives Hermes' own sign-in (`/api/subscriptions`) and
 * reports a link to open, a device code to type, or that it waits for a pasted code or address. No React in here.
 */

export interface PlanSignIn {
  state: 'starting' | 'waiting' | 'done' | 'failed' | 'cancelled'
  action: 'add' | 'logout'
  url: string
  /** A device code to type on the provider's page (ChatGPT). */
  code: string
  /** What Hermes waits for: the code Claude shows, or the address Google's page ended on. */
  ask: '' | 'code' | 'callback'
  error: string
  said: string
  started: number
}

export interface Plan {
  id: string
  name: string
  plan: string
  brand: string
  flow: 'device' | 'code' | 'callback'
  help: string
  /** This PC's Hermes offers it (Gemini needs Hermes' Google plugin). */
  known: boolean
  signedIn: boolean
  onPlan: boolean
  expired: boolean
  account: string
  signin: PlanSignIn | null
}

export interface PlansInfo { plans: Plan[]; keys: string[] }

export const PLANS_PATH = '/api/subscriptions'

/** API keys shown under the plans, in this order (the hub lists the ones it knows). */
export const KEY_ORDER = ['anthropic', 'gemini', 'openrouter']
export const keysToShow = (info: PlansInfo | null) => KEY_ORDER.filter((k) => (info?.keys ?? ['openrouter']).includes(k))

/** A sign-in that is still going (the apps poll while one is). */
export const planBusy = (p: Plan) => !!p.signin && (p.signin.state === 'starting' || p.signin.state === 'waiting')
export const anyBusy = (info: PlansInfo | null) => !!info?.plans.some(planBusy)

/** The one line under a plan's name. */
export function planStatus(p: Plan): string {
  const s = p.signin
  if (!p.known) {
    return p.id === 'google-ai-ultra'
      ? 'Needs Hermes\u2019 Google plugin on the PC: update Hermes, or run "hermes plugins install google".'
      : 'This PC\u2019s Hermes doesn\u2019t offer it yet. Update Hermes on the PC.'
  }
  if (s && planBusy(p)) {
    if (s.action === 'logout') return 'Signing out\u2026'
    if (s.state === 'starting') return 'Starting the sign-in\u2026'
    if (s.code) return `Open the link, sign in and type ${s.code}.`
    if (s.ask === 'code') return `Open the link, sign in to ${p.name} and paste the code it shows below.`
    if (s.ask === 'callback') return 'Open the link and sign in with Google. On a phone, paste the address the page ended on below.'
    return 'Waiting for the sign-in\u2026'
  }
  if (s?.state === 'failed' && !p.signedIn) return s.error || 'The sign-in didn\u2019t finish.'
  if (p.expired) return 'The sign-in expired. Sign in again.'
  if (p.signedIn) {
    const who = p.account.includes('@') ? ` as ${p.account}` : ''
    return `Signed in${who}. Pick ${p.name} models on each bot\u2019s Model page.`
  }
  return `Not signed in. Needs ${p.plan}.`
}

/** A few words for a small row (the iPhone): the full line from planStatus goes under it when there is more to say. */
export function planShort(p: Plan): { text: string; more: boolean } {
  const s = p.signin
  if (!p.known) return { text: 'Not on this PC\u2019s Hermes yet', more: true }
  if (s && planBusy(p)) return { text: s.action === 'logout' ? 'Signing out\u2026' : 'Signing in\u2026', more: s.action === 'add' }
  if (s?.state === 'failed' && !p.signedIn) return { text: 'The sign-in didn\u2019t finish', more: true }
  if (p.expired) return { text: 'The sign-in expired', more: false }
  if (p.signedIn) return { text: p.account.includes('@') ? `Signed in as ${p.account}` : 'Signed in', more: false }
  return { text: `Not signed in`, more: false }
}

/** The main button: Sign in, Sign out, Cancel, or none when Hermes can't offer it. */
export function planButton(p: Plan): 'signin' | 'signout' | 'cancel' | null {
  if (!p.known) return null
  if (planBusy(p)) return 'cancel'
  return p.signedIn && !p.expired ? 'signout' : 'signin'
}

export const askPlaceholder = (p: Plan) =>
  p.signin?.ask === 'callback' ? 'Paste the address (http://127.0.0.1\u2026)' : `Paste the code from ${p.name}`

/** Demo answers for previews: ChatGPT signed in, Gemini signs in with a device-style link. */
export function demoPlans(state: { gemini: '' | 'waiting' | 'done' }): PlansInfo {
  const base = { known: true, onPlan: false, expired: false, account: '', signin: null as PlanSignIn | null }
  const now = Date.now() / 1000
  return {
    keys: ['openrouter', 'anthropic', 'gemini'],
    plans: [
      { ...base, id: 'openai-codex', name: 'ChatGPT', plan: 'ChatGPT Plus or Pro', brand: 'openai', flow: 'device',
        help: 'Open the link on any device, sign in to ChatGPT and type the code shown here.', signedIn: true, onPlan: true, account: 'sam@example.com' },
      { ...base, id: 'google-ai-ultra', name: 'Gemini', plan: 'Google AI Ultra', brand: 'gemini', flow: 'callback',
        help: 'Sign in with Google. On the PC the browser finishes by itself; on a phone, paste the address the page ends on.',
        signedIn: state.gemini === 'done', onPlan: state.gemini === 'done',
        signin: state.gemini === 'waiting' ? { state: 'waiting', action: 'add', url: 'https://accounts.google.com/o/oauth2/auth', code: '',
          ask: 'callback', error: '', said: '', started: now } : null },
    ],
  }
}
