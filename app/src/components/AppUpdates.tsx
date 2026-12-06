import { useEffect, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import { create } from 'zustand'
import { hub, isTauri } from '../lib/hub'
import { useGroove } from '../lib/store'
import { useAsk } from '../lib/ask'
import { Dialog } from './NewBotDialog'

type Status = { state: string; message?: string; notes?: string[] }
type DesktopUpdate = {
  ok: boolean; error?: string; available: boolean; retry?: boolean; target?: string; current?: string
  platform?: string; checkedAt?: number; changes?: string[]; iphoneRebuild?: boolean; status: Status
  last?: { at: number; relaunch?: boolean }
}
type PhoneUpdate = {
  upToDate: boolean; latest: { id: string; commit: string } | null; released: { id: string; commit: string } | null; status: Status
}

const useDesktopUpdate = create<{
  view?: DesktopUpdate; action?: 'check' | 'apply'; error?: string; dismissed?: string; started?: number
}>(() => ({}))
const desktopState = useDesktopUpdate.getState
const setDesktop = useDesktopUpdate.setState
let request = 0
let reading = false
const awaitingUpdate = (view?: DesktopUpdate) => !!(view?.available || view?.retry)
const updateKey = (view?: DesktopUpdate) => view?.target ?? view?.current ?? ''

async function readDesktop(action?: 'check' | 'apply') {
  if (desktopState().action || (!action && reading)) return
  const id = ++request
  if (!action) reading = true
  if (action) setDesktop({ action, error: undefined, ...(action === 'apply' ? { started: desktopState().view?.last?.at ?? 0 } : {}) })
  try {
    const view = action === 'apply'
      ? await hub.rest<DesktopUpdate>('/api/code-update/apply', {})
      : await hub.rest<DesktopUpdate>(`/api/code-update${action === 'check' ? '?check=1' : ''}`)
    if (id !== request) return
    setDesktop({ view })
    const { started } = desktopState()
    if (started !== undefined && view.last && view.last.at > started) {
      setDesktop({ started: undefined })
      if (view.platform === 'darwin' && view.last.relaunch && isTauri()) {
        const { relaunch } = await import('@tauri-apps/plugin-process')
        await relaunch().catch(() => { throw new Error('Update installed. Quit Ghost Bot and open it again.') })
      }
    } else if (view.status.state === 'failed' || (action === 'apply' && view.status.state !== 'updating')) {
      setDesktop({ started: undefined })
    }
  } catch (e) {
    if (id !== request) return
    if (action === 'apply') setDesktop({ started: undefined })
    if (action || desktopState().view) setDesktop({ error: (e as Error).message })
  } finally {
    if (!action) reading = false
    if (action) setDesktop({ action: undefined })
  }
}

export function DesktopUpdatePrompt() {
  const conn = useGroove((s) => s.conn)
  const ask = useAsk((s) => s.current)
  const { view, action, started, dismissed } = useDesktopUpdate()
  const busy = action === 'apply' || started !== undefined || view?.status.state === 'updating'
  useEffect(() => {
    if (conn !== 'open' && conn !== 'demo') return
    const refresh = () => void readDesktop()
    refresh()
    return hub.on((event) => { if (event.type === 'code-update') refresh() })
  }, [conn])
  useEffect(() => {
    if (!isTauri() || view?.platform !== 'darwin' || conn !== 'open') return
    const check = () => {
      const current = desktopState()
      if (current.started === undefined && current.view?.status.state !== 'updating' &&
          Date.now() - (current.view?.checkedAt ?? 0) * 1000 >= 600_000) void readDesktop('check')
    }
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [conn, view?.platform])
  useEffect(() => {
    if (!busy || conn !== 'open') return
    const timer = window.setInterval(() => void readDesktop(), 1800)
    return () => window.clearInterval(timer)
  }, [busy, conn])

  const key = updateKey(view)
  const close = () => setDesktop({ dismissed: key })
  const error = useDesktopUpdate((s) => s.error)
  const status = view?.status
  const canPrompt = isTauri() && view?.platform === 'darwin' && !ask && key !== dismissed && (awaitingUpdate(view) || busy || !!error && view.status.state === 'done')
  return <AnimatePresence>{canPrompt && (
    <Dialog key="desktop-update" title={busy ? 'Updating Ghost Bot' : 'Ghost Bot update available'} onClose={close}>
      <div className="update-copy" aria-live="polite">
        {busy ? status?.message || 'Preparing the update…' : error || (status?.state === 'failed' ? status.message : 'Update Ghost Bot and reopen the app when it’s ready.')}
      </div>
      {!busy && !!view.changes?.length && <ul className="update-copy code-update-list">{view.changes.slice(0, 5).map((change, i) => <li key={i}>{change}</li>)}</ul>}
      <div className="dialog-foot">
        <button className="pill-btn" onClick={close}>{busy ? 'Hide' : 'Later'}</button>
        {!busy && awaitingUpdate(view) && <button className="pill-btn primary" disabled={!!action} onClick={() => void readDesktop('apply')}>{view.retry ? 'Retry update' : 'Update'}</button>}
      </div>
    </Dialog>
  )}</AnimatePresence>
}

export function AppUpdateSettings() {
  const { view, action, started, error } = useDesktopUpdate()
  const [phone, setPhone] = useState<PhoneUpdate>()
  const [phoneError, setPhoneError] = useState('')
  const [retrying, setRetrying] = useState(false)
  const phoneBusy = retrying || phone?.status.state === 'publishing'
  useEffect(() => {
    let active = true
    const load = () => void hub.rest<PhoneUpdate>('/api/phone-update').then((next) => {
      if (active) { setPhone(next); setPhoneError('') }
    }, (e: Error) => { if (active) setPhoneError(e.message) })
    load()
    const off = hub.on((event) => { if (event.type === 'phone-update' || event.type === 'code-update') load() })
    const timer = window.setInterval(load, phoneBusy ? 2200 : 15000)
    return () => { active = false; off(); window.clearInterval(timer) }
  }, [phoneBusy])
  const retryPhone = async () => {
    if (phoneBusy) return
    setRetrying(true)
    try {
      setPhone(await hub.rest<PhoneUpdate>('/api/phone-update/publish', {}))
      setPhoneError('')
    } catch (e) { setPhoneError((e as Error).message) }
    finally { setRetrying(false) }
  }
  const pending = awaitingUpdate(view)
  const busy = started !== undefined || view?.status.state === 'updating'
  const phoneFailure = phone?.status.state === 'failed' && phone.status.message
  const waiting = phone?.upToDate && phone.latest && phone.latest.id !== phone.released?.id
  const desktopStatus = busy ? view?.status.message || 'Preparing the update…' : error ||
    (view?.status.state === 'failed' || view?.status.state === 'done' ? view.status.message : undefined) ||
    (view?.error ?? (pending ? 'Update available' : view?.current ? `Up to date · ${view.current}` : 'Checking…'))
  return <div className="local-models update-settings">
    <div className="update-row">
      <div className="update-copy"><div className="tile-title">Ghost Bot {__APP_VERSION__}</div><div className="tile-desc" aria-live="polite">{desktopStatus}</div></div>
      <button className={`pill-btn${pending ? ' primary' : ''}`} disabled={!!action || busy} onClick={() => void readDesktop(pending ? 'apply' : 'check')}>
        {busy ? 'Updating…' : action === 'check' ? 'Checking…' : view?.retry ? 'Retry update' : pending ? 'Update' : 'Check for updates'}
      </button>
    </div>
    {view?.iphoneRebuild && pending && <div className="tile-desc update-copy">This version requires a new iPhone build.</div>}
    {view?.status.state === 'done' && view.status.notes?.map((note) => <div className="tile-desc update-copy" key={note}>{note}</div>)}
    <div className="update-row">
      <div className="update-copy"><div className="tile-title">iPhone</div><div className="tile-desc" aria-live="polite">
        {phoneError || (phoneBusy ? 'Preparing the iPhone update…' : phoneFailure ? 'The iPhone update could not be built.'
          : waiting ? 'Update ready. Open Ghost Bot on your iPhone and tap Update.' : phone?.released && phone.upToDate ? `Available to your iPhone · ${phone.released.commit}`
          : phone ? 'Waiting for the hub to prepare the iPhone update.' : 'Checking…')}
      </div></div>
      {!!phoneFailure && <button className="pill-btn" disabled={busy || phoneBusy} onClick={() => void retryPhone()}>Retry iPhone build</button>}
    </div>
    {!!phoneFailure && <details className="tile-desc update-copy"><summary>Build details</summary><div>{phoneFailure}</div></details>}
  </div>
}
