import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CreditCard, KeyRound, LogIn, Lock, Monitor, ShieldCheck } from 'lucide-react'
import { hub, computerWord } from '../lib/hub'
import { openExternal } from '../lib/open'
import { useGroove } from '../lib/store'
import { answerCard } from '../lib/cardAnswer'
import { TakeoverDialog } from './Takeover'
import { TAKEOVER_DONE, TAKEOVER_SKIP, takeoverPreviewPath } from '../lib/takeover'
import { CODE_DONE, CODE_SKIPPED, connectorName, LOGIN_DONE, loginMissing, loginResult, LOGIN_SKIPPED, PAY_DENIED, payAllowed, secureReady, secureValue, signInState, upsertSignIn, answerVaultRequest, type SecureAsk, type SignInCard, type SignInState } from '../lib/secure'
import { formatExpiry, groupCard, previewCard, VAULT_FIELDS } from '../lib/vault'
import { CardFace } from './CardFace'
import { VaultAddDialog } from './Vault'

const DONE: Record<SecureAsk['status'], string> = { open: '', sent: 'Sent to the bot', skipped: 'Skipped', withdrawn: 'No longer needed' }

/** A bot needs a code, a login or a password. Typed values go straight to Hermes on the PC, never into the chat. */
export function SecureAskCard({ ask }: { ask: SecureAsk }) {
  const answer = useGroove((s) => s.answerAsk)
  const [values, setValues] = useState<Record<string, string>>({})
  const open = ask.status === 'open'
  const ready = secureReady(ask, values)
  return (
    <form className={`secure-card${open ? '' : ' done'}`} autoComplete="off"
      onSubmit={(e) => { e.preventDefault(); if (ready) { answer(ask.id, secureValue(ask, values)); setValues({}) } }}>
      <div className="secure-head">
        <span className="secure-icon">{ask.method.startsWith('vault.save') ? <KeyRound size={16} /> : <Lock size={16} />}</span>
        <div className="secure-title">
          <strong>{ask.title}</strong>
          <small>{open ? ask.detail : DONE[ask.status]}</small>
        </div>
      </div>
      {open && (
        <>
          {ask.fields.map((f, i) => (
            <label key={f.name} className="secure-field">
              <span>{f.label}</span>
              <input className="field" type={f.secret ? 'password' : 'text'} inputMode={f.numeric ? 'numeric' : undefined}
                autoComplete={f.autoComplete ?? 'off'} placeholder={f.placeholder} autoFocus={i === 0} spellCheck={false}
                value={values[f.name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} />
            </label>
          ))}
          <div className="secure-actions">
            <button type="button" className="pill-btn sm" onClick={() => answer(ask.id, null)}>Skip</button>
            <button type="submit" className="pill-btn sm primary" disabled={!ready}>{ask.submit}</button>
          </div>
        </>
      )}
    </form>
  )
}

/** A bot wants you to do a step in its browser yourself. Laid out like Grok's "Action needed" card: a live still
 *  of the bot's page, then Skip / I'm done / Take over (same card as the iPhone). */
function TakeoverCardView({ card }: { card: SignInCard }) {
  const bot = useGroove((s) => s.bots.find((b) => b.profile === card.profile))
  const name = bot?.name ?? 'The bot'
  const desktop = card.mode === 'desktop'
  const [open, setOpen] = useState(false)
  const [shot, setShot] = useState('')
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (desktop || card.done || hub.demo || open) return
    let n = 0
    const load = () => setShot(`${hub.media(takeoverPreviewPath(card.profile))}&t=${Date.now()}`)
    load()
    const timer = setInterval(() => { if (++n >= 24) clearInterval(timer); else load() }, 5000)
    return () => clearInterval(timer)
  }, [card.done, card.profile, desktop, open])
  const mark = (how: 'done' | 'skipped') => {
    useGroove.setState((st) => ({ signins: st.signins.map((c) => (c.id === card.id ? { ...c, done: how } : c)) }))
    void hub.rest('/api/signins/done', { id: card.id, how }).catch(() => {})
  }
  const answer = (how: 'done' | 'skipped') => {
    mark(how)
    void hub.rest('/api/takeover/release', { profile: card.profile }).catch(() => {})
    void answerCard(card, how === 'done' ? TAKEOVER_DONE : TAKEOVER_SKIP)
  }
  return (
    <div className={`secure-card takeover-card${card.done ? ' done' : ''}`}>
      <span className="takeover-card-label"><Monitor size={13} /> Computer</span>
      {card.done ? (
        <small className="takeover-card-text">{card.done === 'skipped' ? `Skipped. ${name} carries on without it.` : `Done. ${name} carries on.`}</small>
      ) : <>
        <div className="secure-title">
          <strong>{desktop ? `Whole ${computerWord()}` : 'Action needed'}</strong>
          <small>{card.reason || (desktop ? `Take control of your ${computerWord()}.` : `${name} needs you for a step in its browser.`)}</small>
        </div>
        {!desktop && <button type="button" className="takeover-preview" onClick={() => setOpen(true)} aria-label={`Open ${name}'s browser`}>
          {shot && <img src={shot} alt="" style={shown ? undefined : { opacity: 0 }} onLoad={() => setShown(true)} onError={() => setShown(false)} />}
          {!shown && <span>{name}'s browser</span>}
        </button>}
        <div className="secure-actions">
          <button type="button" className="pill-btn sm ghost" onClick={() => answer('skipped')}>Skip</button>
          <button type="button" className="pill-btn sm" onClick={() => answer('done')}>I'm done</button>
          <button type="button" className="pill-btn sm primary" onClick={() => setOpen(true)}>Take over</button>
        </div>
        {!desktop && <small className="takeover-shield"><ShieldCheck size={13} /> If you sign in, you do it in the browser on {name}'s computer, and the session stays signed in there. Your provider may email you a sign-in alert for a new device.</small>}
      </>}
      {open && createPortal(
        <TakeoverDialog profile={card.profile} botName={name} initialMode={card.mode} cardId={card.id} chat={card.chat} site={card.site} fromCard
          onClose={() => setOpen(false)} onDone={() => mark('done')} />,
        document.body,
      )}
    </div>
  )
}

/** After you sign in to a site during a take-over, an offer to save that login to the vault so bots can use it.
 *  Prompt only: Save opens the New login form with the site filled in; you type the password. Never automatic. */
function SaveLoginCardView({ card }: { card: SignInCard }) {
  const bots = useGroove((s) => s.bots)
  const say = useGroove((s) => s.say)
  const [adding, setAdding] = useState(false)
  const done = card.done
  const mark = (how: 'done' | 'skipped') => {
    useGroove.setState((st) => ({ signins: st.signins.map((c) => (c.id === card.id ? { ...c, done: how } : c)) }))
    void hub.rest('/api/signins/done', { id: card.id, how }).catch(() => {})
  }
  const site = (card.site || '').replace(/^https:\/\//, '')
  const nameOf = (p: string) => bots.find((b) => b.profile === p)?.name ?? (p === 'default' ? 'Assistant' : p)
  return (
    <div className={`secure-card${done ? ' done' : ''}`}>
      <div className="secure-head">
        <span className="secure-icon"><KeyRound size={16} /></span>
        <div className="secure-title">
          <strong>Save this login to your Vault?</strong>
          <small>{done === 'done' ? `Added to your Vault for ${site || 'this site'}.` : done === 'skipped' ? 'Skipped.'
            : `Save the ${site || 'site'} login so your bots can sign in for you. You type the password — it never appears in chat.`}</small>
        </div>
      </div>
      {!done && (
        <div className="secure-actions">
          <button type="button" className="pill-btn sm ghost" onClick={() => mark('skipped')}>Skip</button>
          <button type="button" className="pill-btn sm primary" onClick={() => setAdding(true)}>Save</button>
        </div>
      )}
      {adding && createPortal(
        <VaultAddDialog kind="login" allBots={bots.map((b) => b.profile)} nameOf={nameOf}
          initial={card.site ? { origin: card.site } : undefined}
          onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); mark('done'); say(`Saved ${site || 'the login'} to your Vault`) }} />,
        document.body,
      )}
    </div>
  )
}

/** A bot reached a sign-in page (botctl login). Like Grok's Secure Form: you type the login here, the hub types it
 *  into the bot's page on your PC and presses Enter. The bot never sees it and it never goes into the chat. */
function LoginCardView({ card }: { card: SignInCard }) {
  const bot = useGroove((s) => s.bots.find((b) => b.profile === card.profile))
  const name = bot?.name ?? 'The bot'
  const buyer = card.profile === 'buyer'
  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [save, setSave] = useState(true)
  const passField = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const site = (card.site || '').replace(/^https:\/\//, '')
  const finish = (updated: SignInCard, message: string) => {
    useGroove.setState((st) => ({ signins: upsertSignIn(st.signins, updated) }))
    void answerCard(card, message)
  }
  const submit = async () => {
    const missing = loginMissing(user, pass, save)
    if (missing) {
      setError(missing)
      if (user.trim()) passField.current?.focus()
      return
    }
    setBusy(true)
    setError('')
    try {
      const out = await hub.rest<{ error?: string; filled?: string[]; saved?: boolean; notSaved?: string; note?: string }>('/api/vault/login',
        { id: card.id, username: user, password: pass, save })
      if (out.error) throw new Error(out.error)
      setUser('')
      setPass('')
      const updated = { ...card, done: 'done' as const, filled: out.filled, saved: out.saved, notSaved: out.notSaved }
      finish(updated, out.note ? `${LOGIN_DONE(updated)} (${out.note})` : LOGIN_DONE(updated))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const skip = () => {
    void hub.rest('/api/vault/login', { id: card.id, skip: true }).catch(() => {})
    finish({ ...card, done: 'skipped' }, LOGIN_SKIPPED)
  }
  /** The Buyer only: he uses Google (or Apple, a passkey) at this shop, so the hub sends a take-over card instead. */
  const google = async () => {
    setBusy(true)
    setError('')
    try {
      const out = await hub.rest<{ error?: string }>('/api/vault/login', { id: card.id, google: true })
      if (out.error) throw new Error(out.error)
      useGroove.setState((st) => ({ signins: upsertSignIn(st.signins, { ...card, done: 'google' }) }))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className={`secure-card${card.done ? ' done' : ''}`} autoComplete="off"
      onSubmit={(e) => { e.preventDefault(); if (!busy) void submit() }}>
      <div className="secure-head">
        <span className="secure-icon"><LogIn size={16} /></span>
        <div className="secure-title">
          <strong>{card.done === 'done' ? loginResult(card, site, name).title : card.done && card.done !== 'google' ? 'Sign-in skipped' : `Sign in to ${site}`}</strong>
          <small>{card.done === 'done' ? loginResult(card, site, name).detail : card.done === 'google' ? `Sign in there in ${name}'s browser, on the card below.` : card.done ? `${name} carries on without it.`
            : `${card.reason ? `${card.reason.replace(/[.\s]+$/, '')}. ` : ''}Type your login and it goes straight into ${name}'s page on your ${computerWord()}. ${name} never sees it.`}</small>
          {error && <small className="secure-error">{error}</small>}
        </div>
      </div>
      {!card.done && (
        <>
          <label className="secure-field">
            <span>Email or user name</span>
            <input className="field" type="text" autoComplete="off" spellCheck={false} autoFocus value={user} onChange={(e) => setUser(e.target.value)} />
          </label>
          <label className="secure-field">
            <span>Password</span>
            <input ref={passField} className="field" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} />
          </label>
          <label className="secure-check">
            <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
            <span>{buyer ? `Save it so ${name} signs in by itself next time` : 'Save to my Vault so bots sign in by themselves next time'}</span>
          </label>
          <div className="secure-actions">
            {buyer && <button type="button" className="pill-btn sm ghost" disabled={busy} onClick={() => void google()}>I use Google here</button>}
            <button type="button" className="pill-btn sm ghost" disabled={busy} onClick={skip}>Skip</button>
            <button type="submit" className="pill-btn sm primary" disabled={busy || (!user && !pass)}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </div>
        </>
      )}
    </form>
  )
}
/** A page in the bot's browser wants a code sent to you by text or email (botctl code): a 2-step sign-in or a bank's
 *  3-D Secure check. You type it here, the hub types it into the page (or the bank's box inside it) and presses Enter. */
function CodeCardView({ card }: { card: SignInCard }) {
  const bot = useGroove((s) => s.bots.find((b) => b.profile === card.profile))
  const name = bot?.name ?? 'The bot'
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const site = (card.site || '').replace(/^https:\/\//, '')
  const finish = (updated: SignInCard, message: string) => {
    useGroove.setState((st) => ({ signins: upsertSignIn(st.signins, updated) }))
    void answerCard(card, message)
  }
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const out = await hub.rest<{ error?: string }>('/api/vault/code', { id: card.id, code })
      if (out.error) throw new Error(out.error)
      setCode('')
      const updated = { ...card, done: 'done' as const }
      finish(updated, CODE_DONE(updated))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const skip = () => {
    void hub.rest('/api/vault/code', { id: card.id, skip: true }).catch(() => {})
    finish({ ...card, done: 'skipped' }, CODE_SKIPPED)
  }
  return (
    <form className={`secure-card${card.done ? ' done' : ''}`} autoComplete="off"
      onSubmit={(e) => { e.preventDefault(); if (!busy && code.trim()) void submit() }}>
      <div className="secure-head">
        <span className="secure-icon"><KeyRound size={16} /></span>
        <div className="secure-title">
          <strong>{card.done === 'done' ? `Code sent to ${site}` : card.done ? 'Code skipped' : `Enter the code for ${site}`}</strong>
          <small>{card.done === 'done' ? `${name} carries on.` : card.done ? `${name} carries on without it.`
            : `${card.reason ? `${card.reason.replace(/[.\s]+$/, '')}. ` : ''}Type the code you got and it goes straight into ${name}'s page. ${name} never sees it.`}</small>
          {error && <small className="secure-error">{error}</small>}
        </div>
      </div>
      {!card.done && (
        <>
          <label className="secure-field">
            <span>Code</span>
            <input className="field" type="text" inputMode="numeric" autoComplete="one-time-code" spellCheck={false} autoFocus
              maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <div className="secure-actions">
            <button type="button" className="pill-btn sm ghost" disabled={busy} onClick={skip}>Skip</button>
            <button type="submit" className="pill-btn sm primary" disabled={busy || !code.trim()}>{busy ? 'Sending…' : 'Send code'}</button>
          </div>
        </>
      )}
    </form>
  )
}
/** A bot needs a login or a card that isn't in your Vault yet (botctl ask-login / ask-card; same card as the iPhone).
 *  You type it here and the hub saves it with Hermes' vault for every bot. Nothing goes into a page or the chat;
 *  the bot only hears the saved item's name. */
function VaultAddCardView({ card }: { card: SignInCard }) {
  const bot = useGroove((s) => s.bots.find((b) => b.profile === card.profile))
  const name = bot?.name ?? 'The bot'
  const want = card.want === 'card' ? 'card' : 'login'
  const fields = VAULT_FIELDS[want].filter((f) => f.name !== 'origin' && f.name !== 'bank' && f.name !== 'billing_postal_code')
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const bots = useGroove((st) => st.bots)
  const unavailable = (card.unavailable ?? []).map((p) => bots.find((b) => b.profile === p)?.name ?? p).join(', ')
  const outcome = unavailable ? `Couldn’t save for ${unavailable}.` : `${name} carries on.`
  const site = (card.site || '').replace(/^https:\/\//, '')
  const ready = !busy && fields.every((f) => f.optional || (values[f.name] ?? '').trim())
  const change = (k: string, v: string) => setValues((old) => ({ ...old, [k]: k === 'card_number' ? groupCard(v) : k === 'expiry' ? formatExpiry(v) : v }))
  const answer = async (skip: boolean) => {
    if (busy || (!skip && !ready)) return
    setBusy(true)
    setError('')
    try {
      const { updated, message } = await answerVaultRequest(card, skip ? null : values, (body) => hub.rest('/api/vault/ask', body))
      setValues({})
      useGroove.setState((st) => ({ signins: upsertSignIn(st.signins, updated) }))
      if (message) void answerCard(card, message)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const title = want === 'card' ? 'Add a card to your Vault' : `Add your ${site} login`
  return (
    <form className={`secure-card${card.done ? ' done' : ''}`} autoComplete="off" onSubmit={(e) => { e.preventDefault(); if (ready) void answer(false) }}>
      <div className="secure-head">
        <span className="secure-icon">{want === 'card' ? <CreditCard size={16} /> : <KeyRound size={16} />}</span>
        <div className="secure-title">
          <strong>{card.done === 'done' ? `Saved to your Vault${card.label ? `: ${card.label}` : ''}` : card.done ? 'Not added' : title}</strong>
          <small>{card.done === 'done' ? outcome : card.done ? `${name} carries on without it.`
            : `${card.reason ? `${card.reason.replace(/[.\s]+$/, '')}. ` : ''}Saved encrypted on your ${computerWord()} for every bot. ${name} never sees it and it never goes in the chat.`}</small>
          {error && <small className="secure-error">{error}</small>}
        </div>
      </div>
      {!card.done && (
        <>
          {want === 'card' && <div className="vault-ask-preview"><CardFace item={previewCard(values, '')} /></div>}
          {fields.map((f) => (
            <label key={f.name} className="secure-field">
              <span>{f.label}{f.optional ? ' (optional)' : ''}</span>
              <input className="field" name={`groove-ask-${f.name}`} type={f.type ?? 'text'} inputMode={f.inputMode} autoComplete="off" spellCheck={false}
                placeholder={f.placeholder} value={values[f.name] ?? ''} onChange={(e) => change(f.name, e.target.value)} />
            </label>
          ))}
          <div className="secure-actions">
            <button type="button" className="pill-btn sm ghost" disabled={busy} onClick={() => void answer(true)}>Not now</button>
            <button type="submit" className="pill-btn sm primary" disabled={!ready}>{busy ? 'Saving…' : 'Save to Vault'}</button>
          </div>
        </>
      )}
    </form>
  )
}
/** A bot is at a checkout and asks to use your saved card there. Allow gives it that card for this one site; the
 *  card number is filled by the vault on your PC and never reaches the bot or the chat. */
function PayCardView({ card }: { card: SignInCard }) {
  const bot = useGroove((s) => s.bots.find((b) => b.profile === card.profile))
  const name = bot?.name ?? 'The bot'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const site = (card.site || '').replace(/^https:\/\//, '')
  const answer = async (choice: 'allow' | 'deny') => {
    setBusy(true)
    setError('')
    try {
      const out = await hub.rest<{ done?: 'done' | 'skipped'; handle?: string; error?: string }>('/api/vault/allow', { id: card.id, choice })
      if (out.error) throw new Error(out.error)
      const updated = { ...card, done: out.done ?? (choice === 'allow' ? 'done' : 'skipped'), handle: out.handle || card.handle }
      useGroove.setState((st) => ({ signins: upsertSignIn(st.signins, updated) }))
      void useGroove.getState().send(card.profile, choice === 'allow' ? payAllowed(updated) : PAY_DENIED)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={`secure-card${card.done ? ' done' : ''}`}>
      <div className="secure-head">
        <span className="secure-icon"><CreditCard size={16} /></span>
        <div className="secure-title">
          <strong>{card.done === 'done' ? `Card allowed on ${site}` : card.done ? 'Payment skipped' : `Use your card on ${site}?`}</strong>
          <small>{card.done === 'done' ? `${name} is paying ${card.reason || ''} with ${card.label || 'your card'}${card.auto ? ' (under your automatic limit)' : ''}.` : card.done ? `${name} won't pay.`
            : `${name} wants to pay for ${card.reason || 'an order'} with ${card.label || 'your saved card'}. The card number stays in your vault; ${name} never sees it.`}</small>
          {error && <small className="secure-error">{error}</small>}
        </div>
      </div>
      {!card.done && (
        <div className="secure-actions">
          <button type="button" className="pill-btn sm ghost" disabled={busy} onClick={() => void answer('deny')}>Not now</button>
          <button type="button" className="pill-btn sm primary" disabled={busy} onClick={() => void answer('allow')}>{busy ? 'Allowing…' : 'Allow'}</button>
        </div>
      )}
    </div>
  )
}

/** A bot asked you to sign in to a connector. The service's own page opens; the bot never sees the account. */
export function SignInCardView({ card }: { card: SignInCard }) {
  if (card.kind === 'pay') return <PayCardView card={card} />
  if (card.kind === 'login') return <LoginCardView card={card} />
  if (card.kind === 'code') return <CodeCardView card={card} />
  if (card.kind === 'vault-add') return <VaultAddCardView key={`${card.id}-${card.done || 'open'}`} card={card} />
  if (card.kind === 'takeover') return <TakeoverCardView card={card} />
  if (card.kind === 'save-login') return <SaveLoginCardView card={card} />
  return <ConnectorSignIn card={card} />
}

function ConnectorSignIn({ card }: { card: SignInCard }) {
  const [opened, setOpened] = useState(false)
  const [checked, setState] = useState<SignInState | 'checking'>('waiting')
  // The hub closes a card Hermes opened in a chat once it is answered or over (KHA-166).
  const skipped = card.done === 'skipped'
  const state = card.done === 'done' ? 'connected' : checked
  const name = connectorName(card.slug)
  const check = async () => {
    if (!card.operation) return
    setState('checking')
    try {
      setState(signInState(await hub.rest<{ settled?: boolean; state?: string }>('/api/connectors/connect', { operation: card.operation })))
    } catch {
      setState('waiting')
    }
  }
  const notNow = () => {
    useGroove.setState((s) => ({ signins: upsertSignIn(s.signins, { ...card, done: 'skipped' }) }))
    void hub.rest('/api/signins/done', { id: card.id, how: 'skipped' }).catch(() => {})
  }
  const done = state === 'connected'
  return (
    <div className={`secure-card${done || skipped ? ' done' : ''}`}>
      <div className="secure-head">
        <span className="secure-icon"><LogIn size={16} /></span>
        <div className="secure-title">
          <strong>Sign in to {name}</strong>
          <small>{done ? 'Connected. The bot can carry on.' : skipped ? 'Not connected.' : state === 'failed' ? 'That sign-in didn\'t work. Try again.' : card.reason || `The bot needs ${name} for this.`}</small>
        </div>
      </div>
      {!done && !skipped && (
        <div className="secure-actions">
          <button type="button" className="pill-btn sm ghost" onClick={notNow}>Not now</button>
          {opened && card.operation && <button type="button" className="pill-btn sm" disabled={state === 'checking'} onClick={() => void check()}>{state === 'checking' ? 'Checking…' : 'I signed in'}</button>}
          <button type="button" className="pill-btn sm primary" onClick={() => { setOpened(true); void openExternal(card.url) }}>Sign in</button>
        </div>
      )}
    </div>
  )
}

/** Recent sign-in cards are placed in the transcript at their original time. */
export function useSignIns(profile: string) {
  const conn = useGroove((s) => s.conn)
  const signins = useGroove((s) => s.signins)
  useEffect(() => {
    if (conn !== 'open') return
    // Cards a bot started before this window opened.
    hub.rest<{ signins: SignInCard[] }>(`/api/signins?profile=${encodeURIComponent(profile)}`).then((d) => {
      // New cards, and answers given on another device while this window was closed.
      const signins = (d.signins ?? []).reduce((all, c) => upsertSignIn(all, { ...c, at: c.at * 1000 }), useGroove.getState().signins)
      useGroove.setState({ signins })
    }).catch(() => {})
  }, [profile, conn])
  return signins
}

export function SecureAsks({ profile }: { profile: string }) {
  const asks = useGroove((s) => s.asks)
  const shown = asks.filter((a) => a.profile === profile && (a.status === 'open' || Date.now() - a.at < 300_000))
  if (!shown.length) return null
  return (
    <div className="secure-asks">
      {shown.map((a) => <SecureAskCard key={a.id} ask={a} />)}
    </div>
  )
}
