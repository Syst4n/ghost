/**
 * Ghost Bot updates, in three steps (the owner, 8 Dec 2026: "one to download the update and one to apply it and rebuild
 * it on the PC, and one to send it to the iPhone; show that a new version is available and what the version is").
 *
 * 1. Download: the hub fetches the new version and checks, without changing a file, that it will install
 *    (hub/groove_hub/code_updates.py download()).
 * 2. Install and rebuild: the hub merges it, rebuilds the web app and this PC's own app (ghost-bot.exe beside the
 *    running one on Windows, Ghost Bot.app on a Mac) and restarts itself once no bot is mid-reply. Then Restart
 *    Ghost Bot opens the new app.
 * 3. Send to iPhone: the hub builds the phone update if needed and lets the iPhone have it (phone_updates.send()).
 *
 * Settings > About shows all three; on the desktop app a card pops up when a new version waits.
 */
import { useEffect, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import { Check, Loader2 } from 'lucide-react'
import { create } from 'zustand'
import { hub, isTauri } from '../lib/hub'
import { useGroove } from '../lib/store'
import { useAsk } from '../lib/ask'
import { Dialog } from './NewBotDialog'

import {
  isUpdating as isBusy, phoneStep, updateStep, type CodeUpdate as DesktopUpdate, type PhoneUpdate,
  type UpdateAction as Action, type UpdateStatus as Status, type UpdateStep,
} from '../lib/codeUpdates'

const useDesktopUpdate = create<{
  view?: DesktopUpdate; action?: Action; error?: string; dismissed?: string; started?: number
}>(() => ({}))
const desktopState = useDesktopUpdate.getState
const setDesktop = useDesktopUpdate.setState
let request = 0
let reading = false
const OPENED = Date.now() / 1000
const awaitingUpdate = (view?: DesktopUpdate) => !!(view?.available || view?.retry)
const updateKey = (view?: DesktopUpdate) => view?.target ?? view?.current ?? ''

/** The desktop app says which build it is, so the hub can tell when it needs a rebuild or a restart. */
function windowQuery(): Record<string, string> {
  return isTauri() ? { build: typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : '', app: __APP_VERSION__ } : {}
}

async function readDesktop(action?: Action) {
  if (desktopState().action || (!action && reading)) return
  const id = ++request
  if (!action) reading = true
  const installing = action === 'apply' || action === 'rebuild' || action === 'restart-hub'
  if (action) setDesktop({ action, error: undefined, ...(installing ? { started: desktopState().view?.last?.at ?? 0 } : {}) })
  const query = new URLSearchParams(windowQuery())
  try {
    const view = action === 'apply' || action === 'rebuild'
      ? await hub.rest<DesktopUpdate>('/api/code-update/apply', { ...windowQuery(), rebuild: action === 'rebuild' })
      : action === 'download' ? await hub.rest<DesktopUpdate>(`/api/code-update/download?${query}`, {})
      : action === 'restart-hub' ? await hub.rest<DesktopUpdate>(`/api/code-update/restart?${query}`, {})
      : await hub.rest<DesktopUpdate>(`/api/code-update?${action === 'check' ? 'check=1&' : ''}${query}`)
    if (id !== request) return
    setDesktop({ view, ...(action === 'check' && !isBusy(view) ? { error: undefined } : {}) })
    // An install or a hub restart is over once the hub answers and isn't busy (after its own restart, if any).
    const { started } = desktopState()
    if (started !== undefined && !isBusy(view)) {
      setDesktop({ started: undefined })
      // The Mac rebuilt and installed the app: reopen it at once, as before 0.3.6. Windows asks with Restart Ghost Bot.
      if (view.last && view.last.at > started && view.platform === 'darwin' && view.last.relaunch && isTauri()) await restartApp()
    }
  } catch (e) {
    if (id !== request) return
    // While the hub restarts for the new code it doesn't answer: keep waiting quietly.
    if (desktopState().started !== undefined && !action) return
    if (installing && action !== 'restart-hub') setDesktop({ started: undefined })
    if (action || desktopState().view) setDesktop({ error: (e as Error).message })
  } finally {
    if (!action) reading = false
    if (action) setDesktop({ action: undefined })
  }
}

async function restartApp() {
  setDesktop({ error: undefined })
  try {
    if (desktopState().view?.platform === 'win32') {
      // Windows: the shell closes this window and opens the new ghost-bot.exe once it has gone. relaunch() started
      // the new app while this one still ran, so the new one handed itself over to the old window and quit: the
      // old app stayed open and Restart Ghost Bot came back every time (9 Dec 2026).
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('restart_into_new_build')
      return
    }
    const { relaunch } = await import('@tauri-apps/plugin-process')
    await relaunch()
  } catch (e) {
    const why = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
    setDesktop({ error: `${why ? why + ' ' : ''}Close Ghost Bot (Quit from its icon by the clock) and open it again from the Start menu to use the new version.`.trim() })
  }
}

/** Polls while the hub works on an update (it restarts at the end, so failed reads are expected then). */
function useDesktopPolling() {
  const conn = useGroove((s) => s.conn)
  const { view, started } = useDesktopUpdate()
  const busy = started !== undefined || isBusy(view)
  useEffect(() => {
    if (conn !== 'open' && conn !== 'demo') return
    const refresh = () => void readDesktop()
    refresh()
    return hub.on((event) => { if (event.type === 'code-update') refresh() })
  }, [conn])
  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(() => void readDesktop(), 1800)
    return () => window.clearInterval(timer)
  }, [busy])
}

/** What the PC's update is doing and which one button moves it on (shared with the iPhone, lib/codeUpdates.ts). */
function desktopStep(view: DesktopUpdate | undefined, error: string | undefined, started: number | undefined) {
  const tauri = isTauri()
  return updateStep(view, { error, waiting: started !== undefined, desktop: tauri, opened: tauri ? undefined : OPENED })
}

function since(seconds?: number) {
  if (!seconds) return ''
  const left = Math.max(0, Math.round(Date.now() / 1000 - seconds))
  return left < 60 ? `${left} s` : `${Math.floor(left / 60)} min ${left % 60} s`
}

const STAGES = ['Download', 'Install and rebuild', 'Restart'] as const

function Stepper({ stage, busy, done }: { stage?: number; busy?: boolean; done?: boolean }) {
  if (!stage) return null
  return <ol className="update-steps" aria-label="Update steps">
    {STAGES.map((label, i) => {
      const n = i + 1
      const state = done || n < stage ? 'done' : n === stage ? (busy ? 'busy' : 'now') : 'todo'
      return <li key={label} className={`update-step ${state}`} aria-current={n === stage ? 'step' : undefined}>
        <span className="update-step-dot">{state === 'done' ? <Check size={11} strokeWidth={3} /> : state === 'busy' ? <Loader2 size={11} className="spin" /> : n}</span>
        <span>{label}</span>
      </li>
    })}
  </ol>
}

function runStep(step: UpdateStep) {
  if (step.restart) void restartApp()
  else if (step.reload) window.location.reload()
  else if (step.action) void readDesktop(step.action)
}

export function DesktopUpdatePrompt() {
  const ask = useAsk((s) => s.current)
  const { view, action, started, dismissed, error } = useDesktopUpdate()
  const conn = useGroove((s) => s.conn)
  useDesktopPolling()
  const mac = view?.platform === 'darwin'
  const busy = action === 'apply' || started !== undefined || isBusy(view)
  // The Mac looks for new code itself every 10 minutes while the app is in front (as before 0.3.6).
  useEffect(() => {
    if (!isTauri() || !mac || conn !== 'open') return
    const check = () => {
      const current = desktopState()
      if (current.started === undefined && !isBusy(current.view) && Date.now() - (current.view?.checkedAt ?? 0) * 1000 >= 600_000) void readDesktop('check')
    }
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [conn, mac])

  const key = `${updateKey(view)}:${view?.window?.ready ? 'ready' : ''}`
  const close = () => setDesktop({ dismissed: key })
  const status = view?.status
  if (mac) {
    const canPrompt = isTauri() && !ask && key !== dismissed && (awaitingUpdate(view) || busy || !!error && view?.status.state === 'done')
    return <AnimatePresence>{canPrompt && view && (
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
  // Windows: the same three steps as Settings > About, in a card that pops up when a version waits or is ready.
  const step = desktopStep(view, error, started)
  const canPrompt = isTauri() && view?.platform === 'win32' && !ask && key !== dismissed &&
    (awaitingUpdate(view) || busy || !!view?.window?.ready)
  const target = view?.targetVersion || view?.downloaded?.version || view?.window?.built?.version
  return <AnimatePresence>{canPrompt && view && (
    <Dialog key="desktop-update" title={busy ? 'Updating Ghost Bot' : step.restart ? `Ghost Bot ${target ?? ''} is ready` : `Ghost Bot ${target ?? ''} is available`} onClose={close}>
      <Stepper stage={step.stage} busy={step.busy} />
      <div className={`update-copy update-line${step.problem ? ' problem' : ''}`} aria-live="polite">{step.line}</div>
      {busy && <Progress status={status} />}
      {!busy && !step.restart && !!view.changes?.length && <ul className="update-copy code-update-list">{view.changes.slice(0, 5).map((change, i) => <li key={i}>{change}</li>)}</ul>}
      <div className="dialog-foot">
        <button className="pill-btn" onClick={close}>{busy ? 'Hide' : 'Later'}</button>
        {!busy && step.label && !step.quiet && <button className="pill-btn primary" disabled={!!action} onClick={() => runStep(step)}>{step.label}</button>}
      </div>
    </Dialog>
  )}</AnimatePresence>
}

function Progress({ status }: { status?: Status }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const done = (status?.done ?? []).filter(Boolean)
  if (!done.length && !status?.started) return null
  return <ul className="update-progress" aria-label="Progress">
    {done.map((label, i) => <li key={i} className="done"><Check size={12} strokeWidth={3} />{label}</li>)}
    {status?.state === 'updating' && <li className="now"><Loader2 size={12} className="spin" />{status.message}{status.started ? <span className="update-time">{since(status.started)}</span> : null}</li>}
  </ul>
}

export function AppUpdateSettings() {
  const { view, action, started, error } = useDesktopUpdate()
  useDesktopPolling()
  const [phone, setPhone] = useState<PhoneUpdate>()
  const [phoneError, setPhoneError] = useState('')
  const [sending, setSending] = useState(false)
  const ps = phoneStep(phone, { error: phoneError, sending })
  const phoneBusy = ps.busy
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
  const send = async () => {
    if (phoneBusy) return
    setSending(true)
    try {
      setPhone(await hub.rest<PhoneUpdate>('/api/phone-update/send', {}))
      setPhoneError('')
    } catch (e) { setPhoneError((e as Error).message) }
    finally { setSending(false) }
  }

  const step = desktopStep(view, error, started)
  const target = view?.targetVersion || view?.downloaded?.version
  const details = step.problem && step.line.length > 140

  // The iPhone: what it runs, what the PC has for it, and Send to iPhone.
  const runs = phone?.phone

  return <div className="local-models update-settings">
    <div className="update-row">
      <div className="update-copy">
        <div className="tile-title">Ghost Bot {view?.version || __APP_VERSION__}
          {target && view?.available ? <span className="update-badge">{target} available</span> : null}
        </div>
        {isTauri() && view?.window?.version && view.window.version !== view.version && <div className="tile-desc">This app window: {view.window.version}</div>}
      </div>
      {step.label && !step.busy && <button className={`pill-btn${step.quiet ? '' : ' primary'}`} disabled={!!action}
        onClick={() => runStep(step)}>{action === 'check' ? 'Checking…' : action ? 'Starting…' : step.label}</button>}
    </div>
    <Stepper stage={step.stage} busy={step.busy} />
    {/* While installing, the progress list below names the running step, so the line isn't repeated. */}
    {!(step.busy && view?.status.state === 'updating') && <div className={`tile-desc update-copy update-line${step.problem ? ' problem' : ''}`} aria-live="polite">
      {details ? step.line.slice(0, 140).replace(/\s+\S*$/, '') + '…' : step.line}
    </div>}
    {details && <details className="tile-desc update-copy"><summary>Details</summary><div>{step.line}</div></details>}
    {step.busy && <Progress status={view?.status} />}
    {!step.busy && view?.available && !!view.changes?.length && <>
      <div className="tile-desc update-copy">What’s new in {target}:</div>
      <ul className="tile-desc update-copy code-update-list">{view.changes.slice(0, 6).map((change, i) => <li key={i}>{change}</li>)}</ul>
    </>}
    {view?.iphoneRebuild && view.available && <div className="tile-desc update-copy">This version also needs a new iPhone build from the Mac.</div>}
    {view?.status.state === 'done' && view.status.notes?.map((note) => <div className="tile-desc update-copy" key={note}>{note}</div>)}
    {!step.busy && step.quiet && <div className="tile-desc update-copy">Download fetches the new version and checks it; Install puts it on this {view?.platform === 'darwin' ? 'Mac' : 'PC'} and rebuilds the app.</div>}

    <div className="update-row update-phone">
      <div className="update-copy">
        <div className="tile-title">iPhone{runs?.known && runs.version ? <span className="update-badge quiet">runs {runs.version}</span> : null}</div>
        <div className={`tile-desc${ps.problem ? ' problem' : ''}`} aria-live="polite">{ps.line}</div>
        {!runs && phone && !phoneBusy && <div className="tile-desc">Your iPhone hasn’t checked in with this {view?.platform === 'darwin' ? 'Mac' : 'PC'} yet.</div>}
        {runs && !runs.known && !phoneBusy && <div className="tile-desc">Your iPhone runs the version it was installed with.</div>}
      </div>
      {phoneBusy ? <Loader2 size={16} className="spin update-spinner" aria-label="Working" />
        : ps.canSend && <button className={`pill-btn${ps.sent ? '' : ' primary'}`} onClick={() => void send()}>{ps.label}</button>}
    </div>
    {!!ps.failure && <details className="tile-desc update-copy"><summary>Build details</summary><div>{ps.failure}</div></details>}
  </div>
}
