/** Settings → Models and API keys (PC and web): sign in to ChatGPT, Gemini (and Claude when the hub offers it) once,
 *  and every bot can pick that plan's models. Hermes runs the sign-in on the PC; this shows its link, device code,
 *  and a field for the code or address the provider hands back. Twin of mobile/src/components/Subscriptions.tsx. */
import { useEffect, useRef, useState } from 'react'
import { hub, isTauri } from '../lib/hub'
import { openExternal } from '../lib/open'
import { PLANS_PATH, anyBusy, askPlaceholder, planBusy, planButton, planStatus, type Plan, type PlansInfo } from '../lib/plans'
import { ProviderLogo } from './workflows/ProviderLogo'

export function useSubscriptions() {
  const [info, setInfo] = useState<PlansInfo | null>(null)
  const [error, setError] = useState('')
  const load = (fresh = false) => hub.rest<PlansInfo>(`${PLANS_PATH}${fresh ? '?fresh=1' : ''}`)
    .then((r) => { setInfo(r); setError('') }).catch((e) => setError((e as Error).message))
  useEffect(() => { void load(true) }, [])
  const busy = anyBusy(info)
  useEffect(() => {  // follow a running sign-in until it ends
    if (!busy) return
    const t = setInterval(() => void load(), 2000)
    return () => clearInterval(t)
  }, [busy])
  const act = async (path: string, body: Record<string, string>) => {
    setError('')
    try {
      setInfo(await hub.rest<PlansInfo>(`${PLANS_PATH}/${path}`, body))
    } catch (e) {
      setError((e as Error).message)
      void load()
    }
  }
  return { info, error, act }
}

function PlanRow({ p, act }: { p: Plan; act: (path: string, body: Record<string, string>) => Promise<void> }) {
  const [text, setText] = useState('')
  const [sent, setSent] = useState(false)
  const opened = useRef('')
  const s = p.signin
  const button = planButton(p)
  const busy = planBusy(p)
  // The desktop app opens the sign-in page once, in this computer's browser (Google then finishes by itself on
  // the PC). A web page can't open one without a click, so there the button below does it.
  useEffect(() => {
    if (isTauri() && s?.url && busy && s.action === 'add' && opened.current !== s.url) {
      opened.current = s.url
      void openExternal(s.url)
    }
  }, [s?.url, busy])
  const send = async () => {
    if (!text.trim()) return
    setSent(true)
    await act('answer', { provider: p.id, text: text.trim() })
    setText('')
    setSent(false)
  }
  return (
    <div className="plan-row">
      <div className="local-models-head">
        <div className="plan-name">
          <span className="plan-logo"><ProviderLogo brand={p.brand} size={16} /></span>
          <div>
            <div className="tile-title">{p.name} <span className="plan-kind">{p.plan}</span></div>
            <div className="tile-desc">{planStatus(p)}</div>
          </div>
        </div>
        {button === 'signin' && <button className="pill-btn" onClick={() => void act('signin', { provider: p.id })}>Sign in</button>}
        {button === 'signout' && <button className="pill-btn" onClick={() => void act('signout', { provider: p.id })}>Sign out</button>}
        {button === 'cancel' && <button className="pill-btn" onClick={() => void act('cancel', { provider: p.id })}>Cancel</button>}
      </div>
      {busy && s?.action === 'add' && (s.url || s.code) && (
        <div className="plan-steps">
          {s.url && <button className="pill-btn" onClick={() => void openExternal(s.url)}>Open the sign-in page</button>}
          {s.code && <span className="plan-code" title="Type this code on the page">{s.code}</span>}
        </div>
      )}
      {busy && s?.ask && (
        <div className="form-row">
          <input className="field" type="password" autoComplete="off" spellCheck={false} value={text} placeholder={askPlaceholder(p)}
            onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void send() }} />
          <button className="pill-btn" disabled={sent || !text.trim()} onClick={() => void send()}>{sent ? 'Checking…' : 'Continue'}</button>
        </div>
      )}
      {!p.signedIn && !busy && p.known && <div className="tile-desc plan-help">{p.help}</div>}
    </div>
  )
}

/** The plan rows. Keys for Claude, Gemini and OpenRouter follow under it in Settings (ProviderKey). */
export function Subscriptions({ info, error, act }: ReturnType<typeof useSubscriptions>) {
  return (
    <div className="local-models plans">
      <div className="tile-title">Subscriptions</div>
      <div className="tile-desc">Sign in here once, never in a chat. Every bot can then use that plan’s models at no extra cost.</div>
      {info?.plans.map((p) => <PlanRow key={p.id} p={p} act={act} />)}
      {!info && !error && <div className="tile-desc">Checking…</div>}
      {error && <div className="tile-desc">{error}</div>}
    </div>
  )
}
