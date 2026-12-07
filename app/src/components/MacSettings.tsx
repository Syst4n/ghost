/**
 * Settings > This Mac, in the Mac app only: the Ask-from-anywhere shortcut (quick_ask.rs), opening Ghost Bot at
 * login, and whether the hub's own service is set up (mac_login.rs).
 */
import { useEffect, useState } from 'react'
import { isMacDesktop, isTauri } from '../lib/hub'
import { shortcutLabel } from '../lib/quickAsk'

interface QuickAskSettings { shortcut: string; enabled: boolean }
interface MacStartup { openAtLogin: boolean; hubServiceInstalled: boolean; hubServiceRunning: boolean }

const call = async <T,>(command: string, args?: Record<string, unknown>): Promise<T> => {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(command, args)
}

export function MacSettings() {
  const [ask, setAsk] = useState<QuickAskSettings | null>(null)
  const [draft, setDraft] = useState('')
  const [startup, setStartup] = useState<MacStartup | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void call<QuickAskSettings>('quick_ask_settings').then((s) => { setAsk(s); setDraft(s.shortcut) }).catch(() => undefined)
    void call<MacStartup>('mac_startup').then(setStartup).catch(() => undefined)
  }, [])

  const saveAsk = async (next: QuickAskSettings) => {
    setBusy(true)
    try {
      const saved = await call<QuickAskSettings>('set_quick_ask_settings', { ...next })
      setAsk(saved)
      setDraft(saved.shortcut)
      setNote(saved.enabled ? `Press ${shortcutLabel(saved.shortcut)} in any app to ask a bot.` : 'Ask from anywhere is off.')
    } catch (e) {
      setNote(String(e))
    } finally {
      setBusy(false)
    }
  }

  const toggleLogin = async () => {
    if (!startup) return
    setBusy(true)
    try {
      setStartup(await call<MacStartup>('set_open_at_login', { on: !startup.openAtLogin }))
    } catch (e) {
      setNote(String(e))
    } finally {
      setBusy(false)
    }
  }

  const hubLine = !startup ? '…'
    : startup.hubServiceRunning ? 'Set up. The hub starts at login by itself, even when this app is closed.'
    : startup.hubServiceInstalled ? 'Installed but not running. Restarting Ghost Bot starts it again.'
    : 'Not set up. In the Ghost Bot folder run scripts/mac/install-hub-agent.sh, so the hub runs at login.'

  return (
    <div className="local-models">
      <div className="local-models-head">
        <div>
          <div className="tile-title">Ask from anywhere</div>
          <div className="tile-desc">
            A shortcut that works in every app opens a small box: pick a bot, type, press Return. The answer comes as a
            notification. Selected text can also go there with right-click › Services › Ask Ghost Bot, and files with
            Services › Send to Ghost Bot or by dropping them on the Dock icon.
          </div>
        </div>
        <button className="switch" role="switch" aria-checked={ask?.enabled ?? false} aria-label="Ask from anywhere"
          disabled={busy || !ask} onClick={() => ask && void saveAsk({ ...ask, enabled: !ask.enabled })} />
      </div>
      {ask?.enabled && (
        <div className="form-row">
          <span className="label">Shortcut</span>
          <span className="tile-desc">
            <input className="field" value={draft} aria-label="Ask shortcut" disabled={busy} spellCheck={false}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void saveAsk({ ...ask, shortcut: draft }) }} />{' '}
            <button className="pill-btn" disabled={busy || draft === ask.shortcut} onClick={() => void saveAsk({ ...ask, shortcut: draft })}>Save</button>
            {' '}{shortcutLabel(ask.shortcut)} · for example Option+Space or Cmd+Shift+G
          </span>
        </div>
      )}
      <div className="local-models-head">
        <div>
          <div className="tile-title">Open at login</div>
          <div className="tile-desc">Ghost Bot opens without a window when you log in, so the Ask shortcut, the menu-bar icon and notifications are ready.</div>
        </div>
        <button className="switch" role="switch" aria-checked={startup?.openAtLogin ?? false} aria-label="Open at login"
          disabled={busy || !startup} onClick={() => void toggleLogin()} />
      </div>
      <div className="form-row">
        <span className="label">Hub service</span>
        <span className="tile-desc">{hubLine}</span>
      </div>
      {note && <div className="tile-desc" role="status">{note}</div>}
    </div>
  )
}

/** Only the Mac app has these. */
export const hasMacSettings = () => isTauri() && isMacDesktop()
