/**
 * The Buyer's pay card (KHA-133 step 4). Everything on it was read by the hub from the checkout page itself (total,
 * items, a picture) or from Owner's saved details (address, email, phone), never taken from the bot. Pay lets the
 * hub type the card and press the shop's button once; Change sends other saved details back to the Buyer; Deny stops.
 */
import { useState } from 'react'
import { Check, PencilLine, X } from 'lucide-react'
import { useApprovals } from '../lib/approvalsLive'
import { approvalAge, checkoutFieldLine, type Checkout, type PendingApproval } from '../lib/approvals'

export function PayCard({ item, checkout, name }: { item: PendingApproval; checkout: Checkout; name: string }) {
  const busy = useApprovals((s) => s.busy[item.id])
  const decide = useApprovals((s) => s.decide)
  const [changing, setChanging] = useState(false)
  const [address, setAddress] = useState(checkout.identity)
  const [contact, setContact] = useState(checkout.contact || checkout.identity)
  const [big, setBig] = useState(false)
  const line = checkoutFieldLine(checkout)
  const mismatch = Object.values(checkout.fieldCheck).some((v) => v !== 'match')
  return (
    <div className="approval-card kind-buy pay-card" role="alertdialog" aria-label={`${name} wants to pay ${checkout.total} at ${checkout.site}`}>
      <div className="approval-meta">
        <span className="approval-badge">Pay</span>
        <span>{name} · needs your OK · {approvalAge(item.ts)}</span>
      </div>
      <div className="pay-total">{checkout.total}</div>
      <div className="pay-site">at {checkout.site}</div>
      {checkout.shot && (
        <button className={`pay-shot${big ? ' big' : ''}`} onClick={() => setBig(!big)} aria-label={big ? 'Smaller picture' : 'Bigger picture'}>
          <img src={checkout.shot} alt={`The checkout page at ${checkout.site}`} />
        </button>
      )}
      {checkout.items.length > 0 && (
        <ul className="pay-items selectable">{checkout.items.map((it) => <li key={it}>{it}</li>)}</ul>
      )}
      <dl className="pay-facts selectable">
        <dt>Deliver to</dt><dd>{checkout.address || '—'} <span className="pay-from">({checkout.identity})</span></dd>
        <dt>Contact</dt><dd>{[checkout.email, checkout.phone].filter(Boolean).join(' · ') || '—'}
          {checkout.contact && checkout.contact !== checkout.identity && <span className="pay-from"> ({checkout.contact})</span>}</dd>
        <dt>Card</dt><dd>{checkout.card}</dd>
        <dt>Button</dt><dd>“{checkout.button}”</dd>
        <dt>Limits</dt><dd>{checkout.limits}</dd>
      </dl>
      <div className={`pay-check${mismatch ? ' bad' : ''}`}>{line}</div>
      {changing && (
        <div className="pay-change">
          <label>Address from
            <select value={address} onChange={(e) => setAddress(e.target.value)}>
              {checkout.choices.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label>Email and phone from
            <select value={contact} onChange={(e) => setContact(e.target.value)}>
              {checkout.choices.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="approval-actions pay-actions">
        <button className="approval-btn deny" disabled={Boolean(busy)} onClick={() => void decide(item.id, 'deny')}>
          <X size={15} /> {busy === 'deny' ? 'Stopping…' : 'Deny'}
        </button>
        {changing
          ? <button className="approval-btn" disabled={Boolean(busy)} onClick={() => void decide(item.id, 'change', { identity: address, contact })}>
              <PencilLine size={15} /> {busy === 'change' ? 'Sending…' : 'Use these'}
            </button>
          : <button className="approval-btn" disabled={Boolean(busy) || checkout.choices.length === 0} onClick={() => setChanging(true)}>
              <PencilLine size={15} /> Change
            </button>}
        <button className="approval-btn approve" disabled={Boolean(busy) || changing} onClick={() => void decide(item.id, 'once')}>
          <Check size={15} /> {busy === 'once' ? 'Paying…' : `Pay ${checkout.total}`}
        </button>
      </div>
    </div>
  )
}
