/**
 * Settings > This Mac (and This PC in the Windows app, which has the Ask box and starting with Windows, win_tray.rs): the Ask-from-anywhere shortcut (quick_ask.rs), opening Ghost Bot at
 * login, and whether the hub's own service is set up (mac_login.rs).
 */
import { useEffect, useState } from 'react'
import { isMacDesktop, isTauri, isWindowsDesktop } from '../lib/hub'
import { shortcutLabel } from '../lib/quickAsk'
import { useGroove } from '../lib/store'
import { islandShowsWorking, setIslandShowsWorking } from '../lib/macShell'

/** defaultBot "" means the box offers the bot asked last. */
interface QuickAskSettings { shortcut: string; enabled: boolean; defaultBot: string; answerInBox?: boolean }
interface MacStartup { openAtLogin: boolean; hubServiceInstalled: boolean; hubServiceRunning: boolean }

const call = async <T,>(command: string, args?: Record<string, unknown>): Promise<T> => {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(command, args)
}

export function MacSettings() {
  const windows = isWindowsDesktop()
  const [ask, setAsk] = useState<QuickAskSettings | null>(null)
  const [draft, setDraft] = useState('')
  const [startup, setStartup] = useState<MacStartup | null>(null)
  const [withWindows, setWithWindows] = useState<boolean | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [islandWork, setIslandWork] = useState(islandShowsWorking)
  const bots = useGroove((s) => s.bots).filter((bot) => !bot.hidden)

  useEffect(() => {
    void call<QuickAskSettings>('quick_ask_settings').then((s) => { setAsk(s); setDraft(s.shortcut) }).catch(() => undefined)
    if (windows) void call<boolean>('windows_startup').then(setWithWindows).catch(() => undefined)
    else void call<MacStartup>('mac_startup').then(setStartup).catch(() => undefined)
  }, [windows])

  const saveAsk = async (next: QuickAskSettings) => {
    setBusy(true)
    try {
      const saved = await call<QuickAskSettings>('set_quick_ask_settings', { ...next })
      setAsk(saved)
      setDraft(saved.shortcut)
      const who = bots.find((bot) => bot.profile === saved.defaultBot)?.name
      setNote(!saved.enabled ? 'Ask from anywhere is off.'
        : `Press ${shortcutLabel(saved.shortcut, windows)} in any app to ask ${who ?? 'a bot'}.`)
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

  const toggleWithWindows = async () => {
    setBusy(true)
    try {
      setWithWindows(await call<boolean>('set_windows_startup', { on: !withWindows }))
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
    <div className="local-models ask-card">
      <div className="local-models-head">
        <div>
          <div className="tile-title">Ask from anywhere</div>
          <div className="tile-desc">
            {windows
              ? 'A shortcut that works in every app opens a small box: pick a bot, type, press Enter. The answer comes as a notification.'
              : <>A shortcut that works in every app opens a small box: pick a bot, type, press Return. The answer comes as a
                notification. Selected text can also go there with right-click › Services › Ask Ghost Bot, and files with
                Services › Send to Ghost Bot or by dropping them on the Dock icon.</>}
          </div>
        </div>
        <button className="switch" role="switch" aria-checked={ask?.enabled ?? false} aria-label="Ask from anywhere"
          disabled={busy || !ask} onClick={() => ask && void saveAsk({ ...ask, enabled: !ask.enabled })} />
      </div>
      {ask?.enabled && (
        <div className="ask-rows">
          <div className="ask-row">
            <span className="ask-words"><span className="label">Shortcut</span><small>For example {windows ? 'Alt+Space or Ctrl+Shift+G' : 'Option+Space or Cmd+Shift+G'}.</small></span>
            <span className="ask-field">
              <input className="field" value={draft} aria-label="Ask shortcut" disabled={busy} spellCheck={false}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void saveAsk({ ...ask, shortcut: draft }) }} />
              {draft !== ask.shortcut && <button className="pill-btn" disabled={busy} onClick={() => void saveAsk({ ...ask, shortcut: draft })}>Save</button>}
            </span>
          </div>
          <div className="ask-row">
            <span className="ask-words"><span className="label">Default bot</span><small>The box opens on this bot. You can still pick another one there.</small></span>
            <span className="ask-field">
              <select className="field" value={ask.defaultBot} aria-label="Default bot for the Ask box" disabled={busy}
                onChange={(e) => void saveAsk({ ...ask, defaultBot: e.target.value })}>
                <option value="">The bot you asked last</option>
                {bots.map((bot) => <option key={bot.profile} value={bot.profile}>{bot.name}</option>)}
                {ask.defaultBot && !bots.some((bot) => bot.profile === ask.defaultBot) && (
                  <option value={ask.defaultBot}>{ask.defaultBot} (gone, the box uses the last bot)</option>
                )}
              </select>
            </span>
          </div>
          <div className="ask-row">
            <span className="ask-words"><span className="label">Answers in the box</span><small>Off: the answer comes as a notification.</small></span>
            <button className="switch" role="switch" aria-checked={ask.answerInBox ?? false} aria-label="Show answers in the box"
              disabled={busy} onClick={() => void saveAsk({ ...ask, answerInBox: !ask.answerInBox })} />
          </div>
        </div>
      )}
      {windows && (
        <div className="local-models-head">
          <div>
            <div className="tile-title">Start with Windows</div>
            <div className="tile-desc">Ghost Bot starts without a window when you sign in and waits as an icon near the clock. Closing the window also keeps it there; right-click the icon to quit.</div>
          </div>
          <button className="switch" role="switch" aria-checked={withWindows ?? false} aria-label="Start with Windows"
            disabled={busy || withWindows === null} onClick={() => void toggleWithWindows()} />
        </div>
      )}
      {!windows && (
        <>
          <div className="local-models-head">
            <div>
              <div className="tile-title">Open at login</div>
              <div className="tile-desc">Ghost Bot opens without a window when you log in, so the Ask shortcut, the menu-bar icon and notifications are ready.</div>
            </div>
            <button className="switch" role="switch" aria-checked={startup?.openAtLogin ?? false} aria-label="Open at login"
              disabled={busy || !startup} onClick={() => void toggleLogin()} />
          </div>
          <div className="local-models-head">
            <div>
              <div className="tile-title">Working bots at the notch</div>
              <div className="tile-desc">When nothing waits for you, the island shows which bots are working.</div>
            </div>
            <button className="switch" role="switch" aria-checked={islandWork} aria-label="Working bots at the notch"
              onClick={() => { setIslandShowsWorking(!islandWork); setIslandWork(!islandWork) }} />
          </div>
          <div className="form-row">
            <span className="label">Hub service</span>
            <span className="tile-desc">{hubLine}</span>
          </div>
        </>
      )}
      {note && <div className="tile-desc" role="status">{note}</div>}
    </div>
  )
}

/** The Mac app has all of these; the Windows app has the Ask box ones and starting with Windows. */
export const hasMacSettings = () => isTauri() && (isMacDesktop() || isWindowsDesktop())
