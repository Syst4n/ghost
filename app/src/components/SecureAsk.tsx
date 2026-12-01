import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { KeyRound, LogIn, Lock, Monitor, ShieldCheck } from 'lucide-react'
import { hub } from '../lib/hub'
import { openExternal } from '../lib/open'
import { useGroove } from '../lib/store'
import { TakeoverDialog } from './Takeover'
import { TAKEOVER_DONE, TAKEOVER_SKIP, takeoverPreviewPath } from '../lib/takeover'
import { connectorName, secureReady, secureValue, signInState, type SecureAsk, type SignInCard, type SignInState } from '../lib/secure'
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
    void useGroove.getState().send(card.profile, how === 'done' ? TAKEOVER_DONE : TAKEOVER_SKIP)
  }
  return (
    <div className={`secure-card takeover-card${card.done ? ' done' : ''}`}>
      <span className="takeover-card-label"><Monitor size={13} /> Computer</span>
      {card.done ? (
        <small className="takeover-card-text">{card.done === 'skipped' ? `Skipped. ${name} carries on without it.` : `Done. ${name} carries on.`}</small>
      ) : <>
        <div className="secure-title">
          <strong>{desktop ? 'Whole PC' : 'Action needed'}</strong>
          <small>{card.reason || (desktop ? 'Take control of your PC.' : `${name} needs you for a step in its browser.`)}</small>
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
        <TakeoverDialog profile={card.profile} botName={name} initialMode={card.mode} cardId={card.id} fromCard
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

/** A bot asked you to sign in to a connector. The service's own page opens; the bot never sees the account. */
export function SignInCardView({ card }: { card: SignInCard }) {
  if (card.kind === 'takeover') return <TakeoverCardView card={card} />
  if (card.kind === 'save-login') return <SaveLoginCardView card={card} />
  return <ConnectorSignIn card={card} />
}

function ConnectorSignIn({ card }: { card: SignInCard }) {
  const [opened, setOpened] = useState(false)
  const [state, setState] = useState<SignInState | 'checking'>('waiting')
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
  const done = state === 'connected'
  return (
    <div className={`secure-card${done ? ' done' : ''}`}>
      <div className="secure-head">
        <span className="secure-icon"><LogIn size={16} /></span>
        <div className="secure-title">
          <strong>Sign in to {name}</strong>
          <small>{done ? 'Connected. The bot can carry on.' : state === 'failed' ? 'That sign-in didn\'t work. Try again.' : card.reason || `The bot needs ${name} for this.`}</small>
        </div>
      </div>
      {!done && (
        <div className="secure-actions">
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
      const have = useGroove.getState().signins
      const add = (d.signins ?? []).filter((c) => !have.some((h) => h.id === c.id)).map((c) => ({ ...c, at: c.at * 1000 }))
      if (add.length) useGroove.setState({ signins: [...have, ...add].slice(-20) })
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
