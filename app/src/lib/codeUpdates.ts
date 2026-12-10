/**
 * Ghost Bot updates, the logic both apps share (PC/web Settings > About in components/AppUpdates.tsx, iPhone
 * Settings > About in mobile/src/app/settings.tsx). The hub does the work (hub/groove_hub/code_updates.py and
 * phone_updates.py); this turns its answers into one line and one button per step:
 * 1 Download, 2 Install and rebuild, 3 Restart, plus Send to iPhone.
 */

export type UpdateStatus = {
  state: string; message?: string; notes?: string[]; done?: string[]; started?: number; at?: number; restart?: boolean
}
export type Downloaded = { target: string; version?: string; at: number; changes?: string[]; problem?: string | null }
/** The desktop window that asked: older app code than the PC holds (stale); a newer app built and waiting (ready). */
export type AppWindow = {
  stale: boolean; ready: boolean; version?: string | null; built?: { commit: string; version?: string; at: number } | null; exe?: boolean
}
export type CodeUpdate = {
  ok: boolean; error?: string; available: boolean; retry?: boolean; target?: string; current?: string
  version?: string; targetVersion?: string; running?: string; restartNeeded?: boolean; downloaded?: Downloaded | null
  platform?: string; checkedAt?: number; changes?: string[]; iphoneRebuild?: boolean; status: UpdateStatus
  last?: { at: number; relaunch?: boolean; version?: string; desktop?: boolean; to?: string; notes?: string[] } | null
  window?: AppWindow | null
}
export type PhoneRow = { id: string; commit: string; version?: string; createdAt?: string; notes?: string[] }
export type PhoneUpdate = {
  upToDate: boolean; version?: string; latest: PhoneRow | null; released: PhoneRow | null; status: UpdateStatus
  approval?: boolean; runtimeVersion?: string
  sent?: { at: number; by: string } | null
  phone?: { at: number; id: string; version?: string | null; commit?: string | null; known: boolean } | null
}
export type UpdateAction = 'check' | 'download' | 'apply' | 'rebuild' | 'restart-hub'

export const BUSY_STATES = ['downloading', 'updating', 'restarting']
export const isUpdating = (view?: CodeUpdate | null) => BUSY_STATES.includes(view?.status.state ?? '')

export type UpdateStep = {
  line: string
  /** 1 Download, 2 Install and rebuild, 3 Restart; none when nothing waits. */
  stage?: 1 | 2 | 3
  busy?: boolean
  problem?: boolean
  action?: UpdateAction
  label?: string
  /** Restart Ghost Bot (the desktop app) / reload the web page. */
  restart?: boolean
  reload?: boolean
  /** Nothing waits: the button is a quiet Check now. */
  quiet?: boolean
}

export function ago(seconds: number, now = Date.now()) {
  const mins = Math.max(0, Math.round(now / 60000 - seconds / 60))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}

/** What the PC's update is doing and which one button moves it on. `desktop`: asked by the desktop app (it can
 *  rebuild or restart itself); `opened`: when this page loaded (seconds), for "Reload" after an install. */
export function updateStep(view: CodeUpdate | null | undefined, opts: { error?: string; waiting?: boolean; desktop?: boolean; opened?: number; computer?: string } = {}): UpdateStep {
  const step = nextStep(view, opts)
  // A button that failed says why, with the same button to try again (a failed Restart Ghost Bot used to change
  // nothing on screen, so it looked like the update went round in a circle).
  return opts.error && view && !step.busy ? { ...step, line: opts.error, problem: true } : step
}

function nextStep(view: CodeUpdate | null | undefined, opts: { error?: string; waiting?: boolean; desktop?: boolean; opened?: number; computer?: string }): UpdateStep {
  const computer = opts.computer ?? (view?.platform === 'darwin' ? 'Mac' : 'PC')
  if (!view) return { line: opts.error || 'Checking…' }
  const status = view.status
  const target = view.targetVersion || view.downloaded?.version
  if (opts.waiting || isUpdating(view)) {
    const stage = status.state === 'downloading' ? 1 : status.state === 'restarting' ? 3 : 2
    return { busy: true, stage, line: status.message || 'Preparing the update…' }
  }
  if (status.state === 'blocked' || view.downloaded?.problem) {
    return { line: status.message || view.downloaded?.problem || '', problem: true, stage: 1, action: 'download', label: 'Download again' }
  }
  if (status.state === 'failed') {
    return { line: status.message || 'The update stopped.', problem: true, stage: view.downloaded || view.retry ? 2 : 1,
      action: view.downloaded || view.retry ? 'apply' : view.available ? 'download' : 'check', label: 'Try again' }
  }
  if (view.retry) return { line: 'The new code is in, but the app build didn’t finish.', stage: 2, action: 'apply', label: 'Finish installing' }
  if (view.available && view.downloaded) {
    return { line: `Version ${target} is downloaded and ready to install on the ${computer}.`, stage: 2, action: 'apply',
      label: opts.desktop && view.window?.exe ? 'Install and rebuild' : 'Install' }
  }
  if (view.available) {
    const count = view.changes?.length ?? 0
    return { line: `Version ${target} is available${count ? ` · ${count} change${count === 1 ? '' : 's'}` : ''}.`, stage: 1, action: 'download', label: 'Download' }
  }
  if (opts.desktop && view.window?.ready) {
    return { line: `Ghost Bot ${view.window.built?.version || view.version} is ready. Restart the app to use it.`, stage: 3, restart: true, label: 'Restart Ghost Bot' }
  }
  if (opts.desktop && view.window?.stale && view.window.exe) {
    return { line: `This app window is older than the code on this ${computer} (${view.window.version || 'older'} → ${view.version}).`,
      stage: 2, action: 'rebuild', label: 'Rebuild the app' }
  }
  if (view.restartNeeded || status.restart) {
    return { line: 'The hub still runs the code from before the last update.', stage: 3, action: 'restart-hub', label: 'Restart the hub' }
  }
  if (opts.opened !== undefined && view.last && view.last.at > opts.opened) {
    return { line: `Updated to ${view.last.version || view.version}. Reload this page to use it.`, stage: 3, reload: true, label: 'Reload' }
  }
  if (view.error) return { line: view.error, problem: true }
  return { line: `Up to date${view.checkedAt ? ` · checked ${ago(view.checkedAt)}` : ''}`, action: 'check', label: 'Check now', quiet: true }
}

export function phoneLabel(row?: { version?: string | null; commit?: string | null } | null) {
  if (!row) return ''
  return row.version ? `version ${row.version}` : row.commit ? `build ${row.commit}` : ''
}

/** The iPhone row on the PC: what the phone runs, what the PC has for it, and whether Send to iPhone applies. */
export function phoneStep(phone: PhoneUpdate | null | undefined, opts: { error?: string; sending?: boolean } = {}) {
  const busy = !!opts.sending || ['publishing', 'sending'].includes(phone?.status.state ?? '')
  const latest = phone?.latest
  const runs = phone?.phone
  const onLatest = !!latest && runs?.id === latest.id
  const sent = !!latest && phone?.released?.id === latest.id
  const failure = phone?.status.state === 'failed' ? phone.status.message || 'The iPhone update could not be built.' : ''
  const next = phone?.version && phone.version !== runs?.version ? phone.version : ''
  const line = opts.error || (busy ? phone?.status.message || 'Building the iPhone update…'
    : failure ? 'The iPhone update could not be built.'
    : !phone ? 'Checking…'
    : onLatest && phone.upToDate ? 'Your iPhone has the newest version.'
    : sent && phone.upToDate ? `Sent ${phoneLabel(latest)}${phone.sent?.at ? ` ${ago(phone.sent.at)}` : ''}. Open Ghost Bot on the iPhone and tap Update.`
    : phone.upToDate && latest ? `${phoneLabel(latest).replace(/^v/, 'V')} is ready for your iPhone.`
    : `${next ? `Version ${next}` : 'The newest code'} isn’t built for the iPhone yet.`)
  return {
    line, busy, failure, problem: !!(failure || opts.error), sent: sent && !!phone?.upToDate,
    canSend: !!phone && !busy && !(onLatest && phone.upToDate),
    label: failure ? 'Try again' : sent && phone?.upToDate ? 'Send again' : 'Send to iPhone',
    runs: runs?.known ? runs.version ?? null : null, known: !!runs?.known, seen: !!runs,
  }
}
