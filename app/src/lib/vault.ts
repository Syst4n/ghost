/** The Ghost Bot Vault as the apps see it (PC and iPhone share this file). Hermes encrypts and keeps the values on
 *  the PC; the apps can add, re-hint and remove items, and never get a password, card number or code back. */

export type VaultKind = 'login' | 'card' | 'contact'

export interface VaultItem {
  key: string
  kind: VaultKind
  label: string
  origin: string
  hint: string
  bots: string[]
  username?: string
  email?: string
  last4?: string
  brand?: string
  cardholder_name?: string
  exp_month?: string | number
  exp_year?: string | number
  city?: string
  country?: string
  /** A login with a saved 2-step key: bots type its codes themselves. Never the key itself. */
  two_step?: boolean
  /** A card's bank (a name or its website, for the logo) and colour, picked by the owner. */
  bank?: string
  color?: CardColor
  /** Checkouts a card was allowed on (botctl pay made a copy for each). Each can be removed alone by its key. */
  sites?: { origin: string; key: string; bots: string[] }[]
}

export interface VaultView {
  items: VaultItem[]
  bots: string[]
  unreachable: { profile: string; reason: string }[]
  saved?: { saved: string[]; failed: { profile: string; reason: string }[] }
  /** Totals bots may pay without asking, per currency (0 = always ask). */
  autoPay?: { AED: number; USD: number }
}

export const VAULT_KINDS: { kind: VaultKind; label: string; detail: string }[] = [
  { kind: 'login', label: 'Login', detail: 'User name and password for one website' },
  { kind: 'card', label: 'Card', detail: 'A payment card. Small payments under your limit go through; bigger ones ask you first.' },
  { kind: 'contact', label: 'Contact info', detail: 'An address bots can fill into forms' },
]

/** The fields of the new-item form per kind. `secret` fields go to Hermes and never come back. */
export const VAULT_FIELDS: Record<VaultKind, { name: string; label: string; placeholder?: string; secret?: boolean; type?: string; optional?: boolean; inputMode?: 'numeric' | 'text' | 'email' | 'url'; autoComplete?: string }[]> = {
  login: [
    { name: 'origin', label: 'Website', placeholder: 'amazon.co.uk', inputMode: 'url', autoComplete: 'off' },
    { name: 'username', label: 'User name or email', autoComplete: 'off' },
    { name: 'password', label: 'Password', secret: true, type: 'password', autoComplete: 'new-password' },
    // The key under the site's 2-step QR code ("can't scan it?"): bots then type the 6-digit code themselves.
    { name: 'otp_secret', label: '2-step key', placeholder: 'Key shown under the QR code', secret: true, type: 'password', optional: true, autoComplete: 'off' },
  ],
  card: [
    { name: 'card_number', label: 'Card number', secret: true, inputMode: 'numeric', autoComplete: 'off', placeholder: '1234 5678 9012 3456' },
    { name: 'cardholder_name', label: 'Name on card', autoComplete: 'off', optional: true },
    { name: 'expiry', label: 'Expiry', placeholder: 'MM/YY', inputMode: 'numeric', autoComplete: 'off' },
    { name: 'cvc', label: 'Security code', secret: true, type: 'password', inputMode: 'numeric', autoComplete: 'off', placeholder: '3 or 4 digits' },
    { name: 'billing_postal_code', label: 'Billing postcode', optional: true, autoComplete: 'off' },
    // How the card looks in the Vault (not saved with the card): the bank's name or website for its logo.
    { name: 'bank', label: 'Bank', optional: true, autoComplete: 'off', placeholder: 'Bank name or website' },
  ],
  contact: [
    { name: 'address_line1', label: 'Street' },
    { name: 'address_line2', label: 'Building, apartment', optional: true },
    { name: 'city', label: 'City' },
    { name: 'state', label: 'Emirate or state', optional: true },
    { name: 'postal_code', label: 'Postcode', optional: true },
    { name: 'country', label: 'Country' },
  ],
}

/** Form values that describe how a card looks, not the card itself: sent beside `secret`, never inside it. */
const STYLE_FIELDS = new Set(['bank', 'color'])

/** The request the hub expects: label, hint and bots at the top, every form value under `secret`. */
export function vaultBody(kind: VaultKind, values: Record<string, string>, label: string, hint: string, bots: string[] | null) {
  const secret: Record<string, string> = {}
  for (const f of VAULT_FIELDS[kind]) if (f.name !== 'origin' && !STYLE_FIELDS.has(f.name) && values[f.name]?.trim()) secret[f.name] = f.secret ? values[f.name]! : values[f.name]!.trim()
  return { kind, label: label.trim(), hint: hint.trim(), origin: values.origin?.trim() ?? '', bots: bots ?? [], secret,
    ...(kind === 'card' ? { bank: values.bank?.trim() ?? '', color: values.color ?? '' } : {}) }
}

/** The Name box above each form: optional everywhere; a card gets its last 4 digits added by the hub. */
export const VAULT_NAME: Record<VaultKind, { label: string; placeholder: string }> = {
  login: { label: 'Name (optional)', placeholder: 'Amazon' },
  card: { label: 'Card name (optional)', placeholder: 'Everyday card' },
  contact: { label: 'Name (optional)', placeholder: 'Home' },
}

/** One line under the item's name: the site and user name, the last 4 digits, or the city. Never a secret. */
export function vaultDetail(item: VaultItem): string {
  if (item.kind === 'login') return [item.origin.replace(/^https:\/\//, ''), item.username || item.email, item.two_step && '2-step codes'].filter(Boolean).join(' · ')
  if (item.kind === 'card') {
    const exp = item.exp_month && item.exp_year ? `${String(item.exp_month).padStart(2, '0')}/${String(item.exp_year).slice(-2)}` : ''
    return [item.brand, item.last4 ? `•••• ${item.last4}` : '', exp && `expires ${exp}`].filter(Boolean).join(' · ')
  }
  return [item.city, item.country].filter(Boolean).join(', ')
}

export function vaultBotsText(item: VaultItem, all: string[], nameOf: (profile: string) => string): string {
  if (all.length && all.every((p) => item.bots.includes(p))) return 'All bots'
  return item.bots.map(nameOf).join(', ')
}

/** Card number in groups of four as it's typed. */
export function groupCard(value: string): string {
  return value.replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ')
}

/** "0729" or "07/2029" typed into the expiry box becomes "07/29". */
export function formatExpiry(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 6)
  if (value.includes('/')) return value.replace(/[^\d/]/g, '').slice(0, 7)
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2, 4)}` : digits
}

// --------------------------------------------------------------------------- how a card looks

/** The colours a card can have (same list as the hub's card_face.COLORS). */
export const CARD_COLORS = {
  graphite: '#2b2b30', black: '#0b0b0c', blue: '#1f4fd1', navy: '#14274e', green: '#0f6b4b', aqua: '#0e9fb0',
  purple: '#5b3fd6', red: '#b3261e', gold: '#a9822f', silver: '#8d9299', pink: '#c2417f', orange: '#d4691c',
} as const
export type CardColor = keyof typeof CARD_COLORS

/** The card's colour: the owner's pick, else one that suits its network. */
export function cardColor(item: Pick<VaultItem, 'color' | 'brand'>): string {
  if (item.color && item.color in CARD_COLORS) return CARD_COLORS[item.color]
  return CARD_COLORS[({ Visa: 'navy', Mastercard: 'graphite', 'American Express': 'silver', Discover: 'orange', UnionPay: 'red', JCB: 'green' } as Record<string, CardColor>)[item.brand ?? ''] ?? 'graphite']
}

/** "07/29", or "" when the expiry isn't known. */
export function cardExpiry(item: Pick<VaultItem, 'exp_month' | 'exp_year'>): string {
  return item.exp_month && item.exp_year ? `${String(item.exp_month).padStart(2, '0')}/${String(item.exp_year).slice(-2)}` : ''
}

/** True when the card's expiry month has passed. */
export function cardExpired(item: Pick<VaultItem, 'exp_month' | 'exp_year'>, now = new Date()): boolean {
  const m = Number(item.exp_month), y = Number(String(item.exp_year ?? '').length === 2 ? `20${item.exp_year}` : item.exp_year)
  return !!m && !!y && (y < now.getFullYear() || (y === now.getFullYear() && m < now.getMonth() + 1))
}

/** The bank's website when the owner typed one ("examplebank.com"), for its logo; null for a plain name. */
export function bankSite(bank?: string): string | null {
  const b = (bank ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(b) ? `https://${b}` : null
}

/** What the card's front says for its bank: the typed name, or the website's name ("examplebank.com" -> "Examplebank"). */
export function bankName(bank?: string): string {
  if (!bank?.trim()) return ''
  if (!bankSite(bank)) return bank.trim()
  const host = bankSite(bank)!.replace('https://', '').replace(/^www\./, '')
  const name = host.split('.')[0] ?? host
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** The card's name without the "•••• 1234" the hub adds (the front already shows the digits). */
export function cardTitle(item: Pick<VaultItem, 'label' | 'last4'>): string {
  return item.label.replace(/\s*•+\s*\d{4}\s*$/, '').trim() || item.label
}

/** A site address shown short: "https://www.amazon.co.uk" -> "amazon.co.uk". */
export const siteShort = (origin: string) => origin.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '')

/** The card network from the first digits as they're typed (same ranges as the hub's card_face.network). */
export function cardNetwork(number: string): string {
  const n = number.replace(/\D/g, '')
  const ranges: [string, RegExp][] = [
    ['American Express', /^3[47]/], ['Diners Club', /^3(?:0[0-5]|[689])/], ['JCB', /^35(?:2[89]|[3-8])/], ['UnionPay', /^62/],
    ['Discover', /^6(?:011|4[4-9]|5)/], ['Maestro', /^(?:5[06-8]|6[37])/], ['Mastercard', /^(?:5[1-5]|2(?:2[2-9]|[3-6]|7[01]|720))/], ['Visa', /^4/],
  ]
  return ranges.find(([, re]) => re.test(n))?.[0] ?? 'Card'
}

/** A card as the form shows it while it's typed: only the last 4 digits, never the whole number. */
export function previewCard(values: Record<string, string>, label: string): VaultItem {
  const digits = (values.card_number ?? '').replace(/\D/g, '')
  const [m, y] = (values.expiry ?? '').split('/')
  return {
    key: 'preview', kind: 'card', label: label.trim() || 'New card', origin: '', hint: '', bots: [],
    brand: digits.length >= 1 ? cardNetwork(digits) : undefined, last4: digits.length >= 12 ? digits.slice(-4) : undefined,
    exp_month: m && m.length === 2 ? m : undefined, exp_year: y && y.length === 2 ? y : undefined,
    cardholder_name: values.cardholder_name?.trim() || undefined, bank: values.bank, color: (values.color || undefined) as CardColor | undefined,
  }
}
