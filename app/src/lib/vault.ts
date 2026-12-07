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
    { name: 'otp_secret', label: '2-step key (optional)', placeholder: 'Key shown under the QR code', secret: true, optional: true, autoComplete: 'off' },
  ],
  card: [
    { name: 'card_number', label: 'Card number', secret: true, inputMode: 'numeric', autoComplete: 'off', placeholder: '1234 5678 9012 3456' },
    { name: 'cardholder_name', label: 'Name on card', autoComplete: 'off', optional: true },
    { name: 'expiry', label: 'Expiry', placeholder: 'MM/YY', inputMode: 'numeric', autoComplete: 'off' },
    { name: 'cvc', label: 'Security code', secret: true, type: 'password', inputMode: 'numeric', autoComplete: 'off', placeholder: '3 or 4 digits' },
    { name: 'billing_postal_code', label: 'Billing postcode', optional: true, autoComplete: 'off' },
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

/** The request the hub expects: label, hint and bots at the top, every form value under `secret`. */
export function vaultBody(kind: VaultKind, values: Record<string, string>, label: string, hint: string, bots: string[] | null) {
  const secret: Record<string, string> = {}
  for (const f of VAULT_FIELDS[kind]) if (f.name !== 'origin' && values[f.name]?.trim()) secret[f.name] = f.secret ? values[f.name]! : values[f.name]!.trim()
  return { kind, label: label.trim(), hint: hint.trim(), origin: values.origin?.trim() ?? '', bots: bots ?? [], secret }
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
