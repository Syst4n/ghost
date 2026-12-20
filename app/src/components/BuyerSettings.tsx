/** Settings → Buyer (PC and web, KHA-133 step 4): the money limits the hub holds the Buyer to, and every order it
 *  placed. The hub refuses a purchase over a limit even after Owner's OK on the pay card. Reads /api/buyer/settings. */
import { useEffect, useState } from 'react'
import { hub } from '../lib/hub'
import { buyerFrom, orderLine, type BuyerSettingsData } from '../lib/buyer'

export function BuyerSettings() {
  const [data, setData] = useState<BuyerSettingsData | null>(null)
  const [draft, setDraft] = useState({ perPurchase: '', perMonth: '' })
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const take = (raw: unknown) => {
    const d = buyerFrom(raw)
    setData(d)
    setDraft({ perPurchase: String(d.limits.perPurchase), perMonth: String(d.limits.perMonth) })
  }
  useEffect(() => {
    hub.rest('/api/buyer/settings').then(take).catch(() => setNote('The hub has no Buyer settings yet.'))
  }, [])
  const save = async () => {
    const perPurchase = Number(draft.perPurchase.replace(',', '.'))
    const perMonth = Number(draft.perMonth.replace(',', '.'))
    if (!Number.isFinite(perPurchase) || !Number.isFinite(perMonth) || perPurchase < 0 || perMonth < 0) {
      setNote('Limits are amounts in euros, like 50.')
      return
    }
    setSaving(true)
    try {
      take(await hub.rest('/api/buyer/settings', { perPurchase, perMonth }))
      setNote('Saved. The Buyer can’t go over these, even with your OK.')
    } catch (e) {
      setNote(`Not saved: ${(e as Error).message ?? 'try again'}`)
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="buyer-settings">
      <p className="page-note">The Buyer asks you before every payment, on a card with a picture of the checkout. On top of that, the hub refuses anything over these limits.</p>
      <div className="buyer-limits">
        <label>Per purchase (€)
          <input inputMode="decimal" value={draft.perPurchase} onChange={(e) => setDraft({ ...draft, perPurchase: e.target.value })} />
        </label>
        <label>Per month (€)
          <input inputMode="decimal" value={draft.perMonth} onChange={(e) => setDraft({ ...draft, perMonth: e.target.value })} />
        </label>
        <button className="btn" disabled={saving || !data} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
      {data && <p className="page-note">Spent this month: {data.monthSpent.toFixed(2)} € of {data.limits.perMonth.toFixed(0)} €</p>}
      {note && <p className="page-note">{note}</p>}
      <h3 className="usage-h">Orders</h3>
      {data && !data.orders.length && <p className="page-note">No orders yet.</p>}
      <ul className="buyer-orders">
        {data?.orders.map((o) => {
          const { title, detail } = orderLine(o)
          return <li key={o.id}><strong>{title}</strong><small className="selectable">{detail}</small></li>
        })}
      </ul>
    </div>
  )
}
