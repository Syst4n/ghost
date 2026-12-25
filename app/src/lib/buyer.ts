/** Settings → Buyer data (hub /api/buyer/settings, KHA-133 step 4), shared by the PC, web and iPhone apps. No package
 *  imports: the app tests run this file directly in Node. */
export interface BuyerOrder {
  id: string
  ts: number
  site: string
  total: number
  currency: string
  eur: number
  items: string[]
  identity: string
  contact: string
  status: string
}

export interface BuyerSettingsData {
  limits: { perPurchase: number; perMonth: number }
  monthSpent: number
  orders: BuyerOrder[]
  /** The window where Owner signs in to shops himself is open on the Mac. */
  signinOpen: boolean
  /** The Buyer may read a sign-in code from a text message on this Mac. */
  messageCodes: boolean
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

export function buyerFrom(raw: unknown): BuyerSettingsData {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const lim = (r.limits && typeof r.limits === 'object' ? r.limits : {}) as Record<string, unknown>
  const orders = Array.isArray(r.orders) ? r.orders : []
  return {
    limits: { perPurchase: num(lim.perPurchase, 50), perMonth: num(lim.perMonth, 150) },
    monthSpent: num(r.monthSpent),
    signinOpen: r.signinOpen === true,
    messageCodes: r.messageCodes === true,
    orders: orders.filter((o): o is Record<string, unknown> => !!o && typeof o === 'object').map((o) => ({
      id: str(o.id) || String(num(o.ts)), ts: num(o.ts), site: str(o.site), total: num(o.total), currency: str(o.currency) || 'EUR',
      eur: num(o.eur), items: Array.isArray(o.items) ? o.items.filter((x): x is string => typeof x === 'string') : [],
      identity: str(o.identity), contact: str(o.contact), status: str(o.status),
    })),
  }
}

/** "349.00 SEK at shop.test" and "20 Dec · ≈ 30.50 € · home address · Hand wraps · 349 kr". */
export function orderLine(o: BuyerOrder): { title: string; detail: string } {
  const when = new Date(o.ts * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  const eur = o.currency === 'EUR' ? '' : `≈ ${o.eur.toFixed(2)} €`
  const who = o.contact && o.contact !== o.identity ? `${o.identity}, contact ${o.contact}` : o.identity
  return {
    title: `${o.total.toFixed(2)} ${o.currency} at ${o.site}`,
    detail: [when, eur, who, o.items.slice(0, 2).join(' · ')].filter(Boolean).join(' · '),
  }
}
