import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronDown, CreditCard, KeyRound, Lock, Plus, Search, Trash2, User, X } from 'lucide-react'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { keptRead, read } from '../lib/settingsReads'
import { usePhoneLayout } from '../lib/phoneLayout'
import { Dialog } from './NewBotDialog'
import { SiteIcon } from './Cards'
import { CARD_COLORS, VAULT_FIELDS, VAULT_KINDS, VAULT_NAME, cardTitle, formatExpiry, groupCard, previewCard, siteShort, vaultBody, vaultBotsText, vaultDetail, type CardColor, type VaultItem, type VaultKind, type VaultView } from '../lib/vault'
import { CardFace } from './CardFace'
import { ask } from '../lib/ask'

const ICONS: Record<VaultKind, React.ReactNode> = { login: <KeyRound size={16} />, card: <CreditCard size={16} />, contact: <User size={16} /> }
type VaultFilter = 'all' | 'login' | 'card' | 'more'
const FILTERS: { id: VaultFilter; label: string; kinds: VaultKind[] }[] = [
  { id: 'all', label: 'All', kinds: ['login', 'card', 'contact'] },
  { id: 'login', label: 'Logins', kinds: ['login'] },
  { id: 'card', label: 'Payments', kinds: ['card'] },
  { id: 'more', label: 'More', kinds: ['contact'] },
]

/** The site's URL for an item's origin ("amazon.co.uk" -> https://amazon.co.uk), for its favicon. */
function originUrl(origin: string): URL | null {
  if (!origin) return null
  try { return new URL(/^https?:\/\//i.test(origin) ? origin : `https://${origin}`) } catch { return null }
}

/** Settings > Vault: saved logins, cards and contact info for every bot. Hermes keeps the values encrypted on
 *  this PC; bots fill them into a page without seeing them, and paying with a card asks first. */
export function VaultSettings() {
  const bots = useGroove((s) => s.bots)
  const say = useGroove((s) => s.say)
  const [view, setView] = useState<VaultView | null>(() => keptRead<VaultView>('/api/vault') ?? null)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState<VaultKind | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const [filter, setFilter] = useState<VaultFilter>('all')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string>('')  // the expanded item's key
  const [busyKey, setBusyKey] = useState('')
  const nameOf = (p: string) => bots.find((b) => b.profile === p)?.name ?? (p === 'default' ? 'Assistant' : p)
  const load = () => read<VaultView>('/api/vault').then((v) => { setView(v); setError('') }).catch((e) => setError((e as Error).message))
  useEffect(() => { void load() }, [])

  const counts = useMemo(() => {
    const c = { all: 0, login: 0, card: 0, more: 0 } as Record<VaultFilter, number>
    for (const it of view?.items ?? []) { c.all++; if (it.kind === 'login') c.login++; else if (it.kind === 'card') c.card++; else c.more++ }
    return c
  }, [view])
  const shown = useMemo(() => {
    const kinds = FILTERS.find((f) => f.id === filter)!.kinds
    const q = query.trim().toLowerCase()
    return (view?.items ?? []).filter((it) => kinds.includes(it.kind) &&
      (!q || [it.label, it.origin, it.username, it.email].some((v) => v?.toLowerCase().includes(q))))
  }, [view, filter, query])

  const remove = async (item: VaultItem, site?: { origin: string; key: string }) => {
    const question = site ? `Stop using “${cardTitle(item)}” on ${siteShort(site.origin)}? Bots ask you again before paying there.`
      : `Remove “${item.kind === 'card' ? cardTitle(item) : item.label}” from every bot? Bots can't use it after this.`
    if (!await ask(question, { confirm: 'Remove', danger: true })) return
    setBusyKey(site?.key ?? item.key)
    try { setView(await hub.rest<VaultView>('/api/vault/item/delete', { key: site?.key ?? item.key })) }
    catch (e) { say(`Not removed: ${(e as Error).message}`) }
    finally { setBusyKey('') }
  }
  const saveHint = async (item: VaultItem, hint: string) => {
    if (hint.trim() === item.hint) return
    try { setView(await hub.rest<VaultView>('/api/vault/item', { key: item.key, hint })) }
    catch (e) { say(`Hint not saved: ${(e as Error).message}`) }
  }
  const saveLimit = async (cur: 'AED' | 'USD', raw: string) => {
    const value = Number(raw)
    if (!view?.autoPay || raw.trim() === '' || !Number.isFinite(value) || value === view.autoPay[cur]) return
    try {
      const r = await hub.rest<{ autoPay: { AED: number; USD: number } }>('/api/vault/autopay', { [cur]: value })
      setView({ ...view, autoPay: r.autoPay })
    } catch (e) { say(`Limit not saved: ${(e as Error).message}`) }
  }
  const saveStyle = async (item: VaultItem, change: { bank?: string; color?: string }) => {
    if (change.bank !== undefined && change.bank.trim() === (item.bank ?? '')) return
    try { setView(await hub.rest<VaultView>('/api/vault/item', { key: item.key, ...change })) }
    catch (e) { say(`Not saved: ${(e as Error).message}`) }
  }
  const sub = (it: VaultItem) => it.kind === 'login'
    ? [it.username || it.email, it.origin && siteShort(it.origin) !== it.label ? siteShort(it.origin) : ''].filter(Boolean).join(' · ') || siteShort(it.origin)
    : [it.city, it.country].filter(Boolean).join(', ') || 'Address'
  const cards = shown.filter((it) => it.kind === 'card')

  return (
    <div className="vault">
      <div className="vault-bar">
        <div className="vault-filters" role="tablist" aria-label="Filter the vault">
          {FILTERS.map((f) => (
            <button key={f.id} role="tab" aria-selected={filter === f.id} className={`vault-pill${filter === f.id ? ' on' : ''}`}
              onClick={() => setFilter(f.id)}>
              {f.label} <span className="vault-count">{counts[f.id]}</span>{f.id === 'more' && <ChevronDown size={13} />}
            </button>
          ))}
        </div>
        <div className="vault-tools">
          <label className="vault-search">
            <Search size={15} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search Vault" aria-label="Search the vault" />
          </label>
          <div className="vault-new-wrap">
            <button className="vault-newbtn" onClick={() => setNewOpen((o) => !o)} aria-expanded={newOpen} disabled={!view}>
              <Plus size={15} /> New item <ChevronDown size={14} />
            </button>
            <AnimatePresence>{newOpen && (
              <>
                <button className="menu-scrim" onClick={() => setNewOpen(false)} tabIndex={-1} aria-label="Close" />
                <motion.div className="menu vault-new-menu" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.06 }}>
                  {VAULT_KINDS.map((k) => (
                    <button key={k.kind} className="menu-item" onClick={() => { setNewOpen(false); setAdding(k.kind) }}>
                      <span className="vault-ico sm">{ICONS[k.kind]}</span> {k.label}
                    </button>
                  ))}
                </motion.div>
              </>
            )}</AnimatePresence>
          </div>
        </div>
      </div>
      {error && <div className="form-error">Vault unavailable: {error}</div>}
      {view?.autoPay && (
        <div className="vault-autopay">
          <span>Bots pay without asking up to</span>
          {(['AED', 'USD'] as const).map((cur, i) => (
            <span key={cur} className="vault-autopay-field">
              {i > 0 && <span className="vault-autopay-or">or</span>}
              <span>{cur}</span>
              <input key={`${cur}-${view.autoPay![cur]}`} type="number" min={0} step={10} inputMode="decimal" defaultValue={view.autoPay![cur]}
                aria-label={`Pay without asking up to, in ${cur}`}
                onBlur={(e) => void saveLimit(cur, e.currentTarget.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
            </span>
          ))}
          <small>Above that, or any other currency, you get an Allow card. 0 means always ask.</small>
        </div>
      )}
      {view?.unreachable.length ? (
        <div className="tile-desc vault-warn">Couldn't reach {view.unreachable.map((u) => nameOf(u.profile)).join(', ')}. Their items may be missing here.</div>
      ) : null}
      {view && !shown.length && !error && (
        <div className="vault-empty">
          <Lock size={18} />
          <div>{counts.all ? 'Nothing here for this filter.' : 'Nothing saved yet. Add a login so bots can sign in for you, or a card for purchases you approve.'}</div>
        </div>
      )}
      {cards.length > 0 && (
        <section className="vault-section">
          {filter === 'all' && <h4 className="vault-section-title">Cards</h4>}
          <div className="vault-wallet">
            {cards.map((item) => {
              const expanded = open === item.key
              return (
                <div key={item.key} className={`vault-wallet-item${expanded ? ' open' : ''}`}>
                  <CardFace item={item} open={expanded} onClick={() => setOpen(expanded ? '' : item.key)} />
                  {expanded && (
                    <div className="vault-card-detail">
                      <div className="tile-desc">{[vaultDetail(item), vaultBotsText(item, view!.bots, nameOf)].filter(Boolean).join(' · ')}</div>
                      {!!item.sites?.length && (
                        <div className="vault-sites">
                          <span className="vault-detail-label">Used on</span>
                          {item.sites.map((site) => (
                            <button key={site.key} className="vault-site" disabled={busyKey === site.key} onClick={() => void remove(item, site)}
                              title={`Stop using it on ${siteShort(site.origin)}`}>
                              <SiteIcon url={new URL(site.origin)} /> {siteShort(site.origin)} <X size={12} />
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="vault-sites">
                        <span className="vault-detail-label">Colour</span>
                        <ColorDots value={item.color} onChange={(c) => void saveStyle(item, { color: c })} />
                      </div>
                      <input className="field vault-hint" defaultValue={item.bank ?? ''} placeholder="Bank name or website, for its logo"
                        aria-label={`Bank of ${cardTitle(item)}`} maxLength={60}
                        onBlur={(e) => void saveStyle(item, { bank: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                      <input className="field vault-hint" defaultValue={item.hint} placeholder="Hint for bots, e.g. use for work purchases"
                        aria-label={`Hint for ${cardTitle(item)}`} maxLength={200}
                        onBlur={(e) => void saveHint(item, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                      <button className="pill-btn sm danger" disabled={busyKey === item.key} onClick={() => void remove(item)}>
                        <Trash2 size={14} /> Remove card
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}
      {(['login', 'contact'] as const).map((kind) => {
        const rows = shown.filter((it) => it.kind === kind)
        if (!rows.length) return null
        return (
          <section key={kind} className="vault-section">
            {filter === 'all' && <h4 className="vault-section-title">{kind === 'login' ? 'Logins' : 'Contact info'}</h4>}
            <div className="vault-card">
              {rows.map((item) => {
                const url = item.kind === 'login' ? originUrl(item.origin) : null
                const expanded = open === item.key
                return (
                  <div key={item.key} className={`vault-row-wrap${expanded ? ' open' : ''}`}>
                    <button className="vault-row" onClick={() => setOpen(expanded ? '' : item.key)} aria-expanded={expanded}>
                      <span className="vault-ico">{url ? <SiteIcon key={url.origin} url={url} /> : (ICONS[item.kind] ?? <Lock size={16} />)}</span>
                      <span className="vault-row-text">
                        <span className="vault-row-name">{item.label}</span>
                        <span className="vault-row-sub">{sub(item)}</span>
                      </span>
                      {item.two_step && <span className="vault-badge">2-step</span>}
                      <ChevronDown className="vault-row-chev" size={16} />
                    </button>
                    {expanded && (
                      <div className="vault-detail">
                        <div className="tile-desc">{vaultDetail(item)}{vaultDetail(item) ? ' · ' : ''}{vaultBotsText(item, view!.bots, nameOf)}</div>
                        <input className="field vault-hint" defaultValue={item.hint} placeholder="Hint for bots, e.g. use for work purchases"
                          aria-label={`Hint for ${item.label}`} maxLength={200}
                          onBlur={(e) => void saveHint(item, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
                        <button className="pill-btn sm danger" disabled={busyKey === item.key} onClick={() => void remove(item)}>
                          <Trash2 size={14} /> Remove
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}
      <AnimatePresence>
        {adding && view && <VaultAddDialog kind={adding} allBots={view.bots} nameOf={nameOf} onClose={() => setAdding(null)}
          onSaved={(v) => { setView(v); setAdding(null) }} />}
      </AnimatePresence>
    </div>
  )
}

export function VaultAddDialog({ kind, allBots, nameOf, onClose, onSaved, initial }: {
  kind: VaultKind; allBots: string[]; nameOf: (p: string) => string; onClose: () => void; onSaved: (v: VaultView) => void
  initial?: Record<string, string>
}) {
  const phone = usePhoneLayout()
  const say = useGroove((s) => s.say)
  const [values, setValues] = useState<Record<string, string>>(initial ?? {})
  const [label, setLabel] = useState('')
  const [hint, setHint] = useState('')
  const [chosen, setChosen] = useState<string[] | null>(null) // null = all bots
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const meta = VAULT_KINDS.find((k) => k.kind === kind)!
  const fields = VAULT_FIELDS[kind]
  const ready = fields.every((f) => f.optional || values[f.name]?.trim()) && (chosen === null || chosen.length > 0)
  const change = (name: string, value: string) =>
    setValues((v) => ({ ...v, [name]: name === 'card_number' ? groupCard(value) : name === 'expiry' ? formatExpiry(value) : value }))
  const toggle = (p: string) => setChosen((c) => {
    const now = c ?? []
    const next = now.includes(p) ? now.filter((x) => x !== p) : [...now, p]
    return next.length === allBots.length ? null : next
  })
  const save = async () => {
    if (!ready || busy) return
    setBusy(true)
    setError('')
    try {
      const v = await hub.rest<VaultView>('/api/vault', vaultBody(kind, values, label, hint, chosen))
      setValues({})
      const failed = v.saved?.failed ?? []
      if (failed.length) say(`Saved, but not for ${failed.map((f) => nameOf(f.profile)).join(', ')}.`)
      onSaved(v)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title={`New ${meta.label.toLowerCase()}`} onClose={onClose} sheet={phone}>
      <form className="newbot vault-form" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <div className="tile-desc">{meta.detail}</div>
        {kind === 'card' && (
          <div className="vault-preview">
            <CardFace item={previewCard(values, label)} />
            <ColorDots value={(values.color || undefined) as CardColor | undefined} onChange={(c) => setValues((v) => ({ ...v, color: c }))} />
          </div>
        )}
        <label className="form-row">
          <span className="label">{VAULT_NAME[kind].label}</span>
          <input className="field" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80}
            placeholder={VAULT_NAME[kind].placeholder} />
        </label>
        {fields.map((f) => (
          <label key={f.name} className="form-row">
            <span className="label">{f.label}{f.optional ? ' (optional)' : ''}</span>
            <input className="field" name={`groove-${f.name}`} type={f.type ?? 'text'} inputMode={f.inputMode} autoComplete={f.autoComplete ?? 'off'}
              spellCheck={false} value={values[f.name] ?? ''} placeholder={f.placeholder} onChange={(e) => change(f.name, e.target.value)} />
          </label>
        ))}
        <label className="form-row">
          <span className="label">Hint for bots (optional)</span>
          <input className="field" value={hint} onChange={(e) => setHint(e.target.value)} maxLength={200}
            placeholder={kind === 'card' ? 'Use for work purchases' : kind === 'login' ? 'My personal account' : 'Deliveries go here'} />
        </label>
        <div className="form-row">
          <span className="label">Bots that can use it</span>
          <div className="seg">
            <button type="button" className={`seg-item${chosen === null ? ' on' : ''}`} onClick={() => setChosen(null)}>All bots</button>
            {allBots.map((p) => (
              <button type="button" key={p} className={`seg-item${chosen !== null && chosen.includes(p) ? ' on' : ''}`} onClick={() => toggle(p)}>{nameOf(p)}</button>
            ))}
          </div>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="dialog-foot">
          <button type="button" className="pill-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="pill-btn primary" disabled={!ready || busy}>{busy ? 'Saving…' : 'Save to vault'}</button>
        </div>
      </form>
    </Dialog>
  )
}

/** The colours a card can have: a row of dots, the chosen one ringed (same list as the iPhone). */
export function ColorDots({ value, onChange }: { value?: CardColor; onChange: (c: CardColor) => void }) {
  return (
    <span className="color-dots" role="radiogroup" aria-label="Card colour">
      {(Object.keys(CARD_COLORS) as CardColor[]).map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} title={c}
          className={`color-dot${value === c ? ' on' : ''}`} style={{ ['--dot' as string]: CARD_COLORS[c] }} onClick={() => onChange(c)} />
      ))}
    </span>
  )
}
