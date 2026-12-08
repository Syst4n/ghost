/** A saved card drawn as a real card in the Vault (same look as the iPhone): colour, bank, chip, the last 4 digits,
 *  the name on the card, the expiry and the network's mark. Built only from what the hub shows (never the number). */
import { bankName, bankSite, cardColor, cardExpired, cardExpiry, cardTitle, type VaultItem } from '../lib/vault'
import { SiteIcon } from './Cards'

/** The network's mark, drawn (no logo files): Visa's italic word, Mastercard's two circles, Amex's box. */
export function NetworkMark({ brand }: { brand?: string }) {
  if (brand === 'Mastercard' || brand === 'Maestro') {
    return (
      <span className={`net-mc${brand === 'Maestro' ? ' maestro' : ''}`} aria-label={brand}><i /><i /></span>
    )
  }
  if (brand === 'Visa') return <span className="net-visa">VISA</span>
  if (brand === 'American Express') return <span className="net-amex">AMEX</span>
  return <span className="net-other">{brand && brand !== 'Card' ? brand : ''}</span>
}

export function CardFace({ item, onClick, open }: { item: VaultItem; onClick?: () => void; open?: boolean }) {
  const site = bankSite(item.bank)
  const bank = bankName(item.bank)
  const title = cardTitle(item)
  const exp = cardExpiry(item)
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag className="card-face" style={{ ['--card-bg' as string]: cardColor(item) }} onClick={onClick}
      {...(onClick ? { type: 'button' as const, 'aria-expanded': open } : {})}
      aria-label={`${title}, ${item.brand ?? 'card'}${item.last4 ? ` ending ${item.last4}` : ''}`}>
      <span className="card-face-top">
        {site && <span className="card-face-logo"><SiteIcon url={new URL(site)} /></span>}
        <span className="card-face-bank">{bank || title}</span>
        {cardExpired(item) && <span className="card-face-expired">Expired</span>}
      </span>
      <span className="card-face-chip" />
      <span className="card-face-number">••••&nbsp;&nbsp;••••&nbsp;&nbsp;••••&nbsp;&nbsp;{item.last4 ?? '••••'}</span>
      <span className="card-face-bottom">
        <span className="card-face-who">
          {bank && title !== bank && <small>{title}</small>}
          <span>{(item.cardholder_name || '').toUpperCase() || ' '}</span>
        </span>
        {exp && <span className="card-face-exp"><small>VALID THRU</small><span>{exp}</span></span>}
        <span className="card-face-mark"><NetworkMark brand={item.brand} /></span>
      </span>
    </Tag>
  )
}
