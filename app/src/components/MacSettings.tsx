/**
 * Settings > This Mac, in the Mac app only: the Quick Ask box and its shortcut (quick_ask.rs), starting Ghost Bot
 * at login, and whether the hub runs in the background on its own (mac_login.rs).
 */
import { useEffect, useState } from 'react'
import { isMacDesktop, isTauri } from '../lib/hub'
import { shortcutFromKeys, shortcutLabel } from '../lib/quickAsk'
import { useGroove } from '../lib/store'

/** defaultBot "" means the box opens on the bot asked last. */
interface QuickAskSettings { shortcut: string; enabled: boolean; defaultBot: string }
interface MacStartup { openAtLogin: boolean; hubServiceInstalled: boolean; hubServiceRunning: boolean }

const call = async <T,>(command: string, args?: Record<string, unknown>): Promise<T> => {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(command, args)
}

export function MacSettings() {
  const [ask, setAsk] = useState<QuickAskSettings | null>(null)
  const [startup, setStartup] = useState<MacStartup | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const bots = useGroove((s) => s.bots).filter((bot) => !bot.hidden)

  useEffect(() => {
    void call<QuickAskSettings>('quick_ask_settings').then(setAsk).catch(() => undefined)
    void call<MacStartup>('mac_startup').then(setStartup).catch(() => undefined)
  }, [])

  const saveAsk = async (next: QuickAskSettings) => {
    setBusy(true)
    try {
      setAsk(await call<QuickAskSettings>('set_quick_ask_settings', { ...next }))
      setNote('')
    } catch (e) {
      setNote(String(e))
    } finally {
      setBusy(false)
    }
  }

  // "Change shortcut": the next key combination pressed becomes the shortcut. Esc keeps the old one.
  useEffect(() => {
    if (!listening || !ask) return
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') { setListening(false); return }
      const shortcut = shortcutFromKeys(e)
      if (!shortcut) return
      setListening(false)
      void saveAsk({ ...ask, shortcut })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [listening, ask])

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

  const hubLine = !startup ? 'Checking…'
    : startup.hubServiceRunning ? 'On. Your bots keep working when this app is closed, and the hub starts by itself when you log in.'
    : startup.hubServiceInstalled ? 'Set up but stopped right now. Quitting and reopening Ghost Bot starts it again.'
    : 'Not set up, so your bots only work while this app is open. To fix it, run scripts/mac/install-hub-agent.sh from the Ghost Bot folder.'
  const keys = ask ? shortcutLabel(ask.shortcut) : ''

  return (
    <div className="local-models">
      <div className="local-models-head">
        <div>
          <div className="tile-title">Quick Ask box</div>
          <div className="tile-desc">
            {ask?.enabled
              ? <>Press <b>{keys}</b> in any app to open a small box, ask a bot by typing or speaking, and keep working. The answer arrives as a notification.</>
              : 'Off. Turn it on to ask a bot from any app with a keyboard shortcut, without switching to Ghost Bot.'}
          </div>
        </div>
        <button className="switch" role="switch" aria-checked={ask?.enabled ?? false} aria-label="Quick Ask box"
          disabled={busy || !ask} onClick={() => ask && void saveAsk({ ...ask, enabled: !ask.enabled })} />
      </div>
      {ask?.enabled && (
        <>
          <div className="form-row">
            <span className="label">Shortcut</span>
            <span className="tile-desc">
              <span className="kbd">{listening ? 'Press the new keys…' : keys}</span>{' '}
              <button className="pill-btn" disabled={busy} onClick={() => setListening((on) => !on)}>
                {listening ? 'Cancel' : 'Change'}
              </button>
              {listening && <> Hold Option, Command, Control or Shift and press a key. Esc keeps {keys}.</>}
            </span>
          </div>
          <div className="form-row">
            <span className="label">Opens on</span>
            <span className="tile-desc">
              <select className="field" value={ask.defaultBot} aria-label="Bot the Quick Ask box opens on" disabled={busy}
                onChange={(e) => void saveAsk({ ...ask, defaultBot: e.target.value })}>
                <option value="">The last bot you asked</option>
                {bots.map((bot) => <option key={bot.profile} value={bot.profile}>{bot.name}</option>)}
                {ask.defaultBot && !bots.some((bot) => bot.profile === ask.defaultBot) && (
                  <option value={ask.defaultBot}>A bot that no longer exists (uses the last one)</option>
                )}
              </select>{' '}
              The bot already picked when the box opens. You can switch to another in the box.
            </span>
          </div>
          <div className="tile-desc">
            Two more ways in: select text in any app and right-click › Services › Ask Ghost Bot, or drop files on the
            Ghost Bot icon in the Dock to add them to a chat.
          </div>
        </>
      )}
      <div className="local-models-head">
        <div>
          <div className="tile-title">Start when you log in</div>
          <div className="tile-desc">Ghost Bot starts quietly in the menu bar when you log in, so the shortcut and notifications work without opening it first.</div>
        </div>
        <button className="switch" role="switch" aria-checked={startup?.openAtLogin ?? false} aria-label="Start when you log in"
          disabled={busy || !startup} onClick={() => void toggleLogin()} />
      </div>
      <div className="form-row">
        <span className="label">Background hub</span>
        <span className="tile-desc">{hubLine}</span>
      </div>
      {note && <div className="tile-desc" role="alert">{note}</div>}
    </div>
  )
}

/** Only the Mac app has these. */
export const hasMacSettings = () => isTauri() && isMacDesktop()
