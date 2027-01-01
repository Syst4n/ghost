import { copyText } from '../lib/nativeActions'
import { useCallback, useEffect, useState } from 'react'
import { BellRing, Smartphone, Trash2 } from 'lucide-react'
import { hub, isTauri, computerWord } from '../lib/hub'
import { useGroove } from '../lib/store'
import { keptRead, read } from '../lib/settingsReads'
import { currentSubscription, disablePush, enablePush, pushSupport } from '../lib/notifications'
import { Avatar } from './Avatar'
import { ntfyStatusText, type LastNtfy } from '../lib/ntfyStatus'

interface NotifyInfo {
  publicKey: string
  muted: Record<string, boolean>
  desktop: boolean
  windows: boolean
  /** Which native notification the hub's computer shows. */
  desktopKind?: 'windows' | 'mac' | ''
  /** Mac only: whether macOS lets Ghost Bot show notifications ('missing' = the app's notifier is not installed). */
  macPermission?: 'authorized' | 'denied' | 'not-determined' | 'missing' | 'unknown' | null
  devices: { device: string; added: number; endpoint: string; service: string }[]
  ntfy?: { enabled?: boolean; topic?: string; server?: string }
  lastNtfy?: LastNtfy | null
}

const MAC_PERMISSION_TEXT: Record<string, string> = {
  'not-determined': 'Allow Ghost Bot to show notifications on this Mac.',
  denied: 'Notifications for Ghost Bot are off in System Settings → Notifications.',
  missing: 'Reinstall Ghost Bot (or update it from Settings) to get Mac notifications.',
  unknown: 'macOS did not say whether Ghost Bot may show notifications.',
}

const SUPPORT_TEXT: Record<string, string> = {
  'needs-https': 'Open Ghost Bot from its secure https link to get notifications on this device.',
  'needs-home-screen': 'On iPhone, open the https link in Safari, tap Share, then Add to Home Screen. Open Ghost Bot from the Home Screen and turn notifications on there.',
  'native-app': '',
  unsupported: 'This browser cannot receive push notifications.',
}

/** On the PC: the link that installs Ghost Bot on the iPhone as a Home Screen app with lock-screen push.
 *  Works with a free Apple account (no App Store, no APNs): iOS Web Push over the Tailscale HTTPS address. */
function PhoneSetup() {
  const [links, setLinks] = useState(() => keptRead<{ https: string | null; lan: string | null }>('/api/pair/links'))
  const [error, setError] = useState('')
  const say = useGroove((s) => s.say)
  useEffect(() => {
    if (hub.demo) return
    read<{ https: string | null; lan: string | null }>('/api/pair/links').then(setLinks, (e: Error) => setError(e.message))
  }, [])
  if (hub.demo || (!links && !error)) return null
  const link = links?.https
  return (
    <div className="card phone-setup">
      <Smartphone size={18} />
      <div className="notify-device-text">
        <strong>iPhone notifications</strong>
        {link ? <small>
          Send this link to your iPhone (Tailscale on) and open it in Safari. Tap Share → Add to Home Screen. Open Ghost Bot from the
          Home Screen, paste the same link once if it asks to pair, then Settings → Notifications → Turn on. Keep the link private.
        </small> : <small>{error || 'Turn on Tailscale Serve for the hub to get a secure link for the iPhone.'}</small>}
      </div>
      {link && <button className="pill-btn sm" onClick={() => void copyText(link).then(() => say('iPhone link copied'), () => say('Could not copy the link.'))}>Copy link</button>}
    </div>
  )
}

/** Settings → Notifications: this device, every bot's switch, the other devices that receive pushes. */
export function NotificationSettings() {
  const bots = useGroove((s) => s.bots)
  const muted = useGroove((s) => s.muted)
  const setMuted = useGroove((s) => s.setMuted)
  const active = useGroove((s) => s.active)
  const say = useGroove((s) => s.say)
  const [info, setInfo] = useState(() => keptRead<NotifyInfo>('/api/notify'))
  const [subscribed, setSubscribed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const support = pushSupport()
  const phoneApp = isTauri() && window.matchMedia('(max-width: 720px)').matches

  const load = useCallback(async () => {
    if (hub.demo) return
    setInfo(await read<NotifyInfo>('/api/notify'))
    setSubscribed((await currentSubscription())?.endpoint ?? null)
  }, [])
  useEffect(() => { void load().catch(() => {}) }, [load])

  const mac = info?.desktopKind === 'mac'
  const here = Boolean(subscribed && info?.devices.some((d) => d.endpoint === subscribed))
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true)
    try {
      await fn()
      if (done) say(done)
      await load()
    } catch (e) {
      say((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const testBot = bots.find((b) => b.profile === active) ?? bots[0]

  return (
    <div className="notify-settings">
      <div className="notify-device card">
        <BellRing size={18} />
        <div className="notify-device-text">
          <strong>{isTauri() && !phoneApp ? (mac ? 'This Mac' : 'This PC') : 'This device'}</strong>
          <small>
            {isTauri() && !phoneApp
              ? mac
                ? MAC_PERMISSION_TEXT[info?.macPermission ?? ''] || 'Your Mac shows each bot’s message under its own name and picture while Ghost Bot is in the background. Click one to open that bot.'
                : 'Windows shows each bot’s message under its own name and picture while Ghost Bot is in the background.'
              : phoneApp
                ? 'The iPhone app shows banners while it is open. For lock-screen notifications add Ghost Bot to the Home Screen from Safari and turn them on there.'
                : here ? 'Notifications are on for this device.' : SUPPORT_TEXT[support] || 'Get a notification from each bot, even when Ghost Bot is closed.'}
          </small>
        </div>
        {isTauri() && !phoneApp && mac && info?.macPermission === 'not-determined' ? (
          <button className="pill-btn sm" disabled={busy}
            onClick={() => void run(() => hub.rest('/api/notify/mac-permission', { action: 'request' }))}>Allow</button>
        ) : isTauri() && !phoneApp && mac && info?.macPermission === 'denied' ? (
          <button className="pill-btn sm" disabled={busy}
            onClick={() => void run(() => hub.rest('/api/notify/mac-permission', { action: 'settings' }))}>Open Settings</button>
        ) : isTauri() && !phoneApp ? (
          <button className="switch" role="switch" aria-checked={info?.desktop ?? true} aria-label={mac ? 'Mac notifications' : 'Windows notifications'} disabled={busy || !info}
            onClick={() => void run(() => hub.rest('/api/notify/prefs', { desktop: !(info?.desktop ?? true) }))} />
        ) : support === 'ready' ? (
          <button className="pill-btn sm" disabled={busy} onClick={() => void run(here ? disablePush : enablePush, here ? 'Notifications are off on this device.' : 'Notifications are on.')}>
            {here ? 'Turn off' : 'Turn on'}
          </button>
        ) : null}
      </div>

      {isTauri() && !phoneApp && <PhoneSetup />}

      {info?.ntfy?.enabled && info.ntfy.topic && (
        <div className="card phone-setup">
          <BellRing size={18} />
          <div className="notify-device-text">
            <strong>iPhone alerts (ntfy)</strong>
            <small>The {computerWord()} sends alerts to <b>{info.ntfy.topic}</b> on {(info.ntfy.server || 'https://ntfy.sh').replace(/^https?:\/\//, '')}. Subscribe to this exact topic in the ntfy app. Keep it private.</small>
            <small>{ntfyStatusText(info.lastNtfy)} If the {computerWord()} sends but the iPhone shows nothing, the ntfy app is on another topic or its notifications are off.</small>
          </div>
          <button className="pill-btn sm" onClick={() => void copyText(info.ntfy!.topic!).then(() => say('Topic copied'), () => say('Could not copy the topic.'))}>Copy topic</button>
        </div>
      )}

      <h3 className="notify-label">Bots</h3>
      <div className="card card-list notify-bots">
        {bots.map((bot) => (
          <div key={bot.profile} className="list-row">
            <Avatar bot={bot} size={26} rest />
            <span className="list-title">{bot.name}</span>
            <button className="switch" role="switch" aria-checked={!muted[bot.profile]} aria-label={`Notifications from ${bot.name}`}
              onClick={() => void setMuted(bot.profile, !muted[bot.profile])} />
          </div>
        ))}
      </div>

      {info && info.devices.length > 0 && <>
        <h3 className="notify-label">Devices with push</h3>
        <div className="card card-list">
          {info.devices.map((d) => (
            <div key={d.endpoint} className="list-row">
              <Smartphone size={16} />
              <span className="list-text">
                <span className="list-title">{d.device}{d.endpoint === subscribed ? ' · this device' : ''}</span>
                <span className="list-sub">Added {new Date(d.added * 1000).toLocaleDateString()}</span>
              </span>
              <button className="icon-btn sm" aria-label={`Remove ${d.device}`} disabled={busy}
                onClick={() => void run(() => hub.rest('/api/push/unsubscribe', { endpoint: d.endpoint }), 'Device removed.')}>
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      </>}

      {testBot && !hub.demo && (
        <button className="pill-btn sm notify-test" disabled={busy} onClick={() => void run(async () => {
          const out = await hub.rest<{ windows?: string; mac?: string; push: string[]; ntfy?: string[] }>('/api/notify/test', { profile: testBot.profile })
          say([out.windows ? `Windows: ${out.windows}` : '', out.mac ? `Mac: ${out.mac}` : '', out.push.length ? `Push: ${out.push.join(', ')}` : '', out.ntfy?.length ? `iPhone (ntfy): ${out.ntfy.join(', ')}` : ''].filter(Boolean).join(' · ') || 'No device is set up yet.')
        })}>
          Send a test from {testBot.name}
        </button>
      )}
    </div>
  )
}
