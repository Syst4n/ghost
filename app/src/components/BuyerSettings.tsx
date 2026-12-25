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
  const [opening, setOpening] = useState(false)
  const signin = async (action: 'open' | 'done') => {
    setOpening(true)
    setNote(action === 'open' ? 'Opening the window on your Mac…' : 'Saving your sign-ins…')
    try {
      await hub.rest('/api/buyer/signin', { action })
      take(await hub.rest('/api/buyer/settings'))
      setNote(action === 'open' ? '' : 'Saved. The Buyer stays signed in at those shops.')
    } catch (e) {
      setNote((e as Error).message || 'That didn’t work. Try again.')
    } finally {
      setOpening(false)
    }
  }
  const flip = async (key: 'messageCodes', on: boolean) => {
    try {
      take(await hub.rest('/api/buyer/settings', { [key]: on }))
      setNote('Saved.')
    } catch (e) {
      setNote(`Not saved: ${(e as Error).message ?? 'try again'}`)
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
      {data && (
        <>
          <h3 className="usage-h">Shop sign-ins</h3>
          <p className="page-note">{data.signinOpen
            ? 'The window is open on your Mac. Sign in to your shops there, also with Google, then press Done. The Buyer waits until then.'
            : 'Sign in once per shop in the Buyer’s own browser, also with Google. It opens on your Mac. Your Google account itself is signed out again when you press Done.'}</p>
          <button className="btn" disabled={opening} onClick={() => void signin(data.signinOpen ? 'done' : 'open')}>{data.signinOpen ? 'Done' : 'Sign in to shops'}</button>
          <label className="page-note"><input type="checkbox" checked={data.messageCodes} onChange={(e) => void flip('messageCodes', e.target.checked)} />{' '}
            Read sign-in codes from Messages. Needs Full Disk Access on this Mac. Bank payment checks stay with you.</label>
        </>
      )}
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
