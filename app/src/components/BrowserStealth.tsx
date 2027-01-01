import { useEffect, useState } from 'react'
import { Globe } from 'lucide-react'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { keptRead, read } from '../lib/settingsReads'

interface StealthView { on: boolean; hidden?: boolean }

/** Settings > Bots: stealth browsing. The bots' browser runs headless by default, which many shops block;
 * this runs it headed with the automation flag off so those sites load, while take-over, snapshots and saved
 * logins stay exactly the same. On a Mac it stays headless with a normal user agent, so no window ever shows
 * (KHA-114). Written into every bot's own Hermes config. */
export function BrowserStealth() {
  const say = useGroove((s) => s.say)
  const [on, setOn] = useState<boolean | null>(() => keptRead<StealthView>('/api/browser-stealth')?.on ?? null)
  const [hidden, setHidden] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    read<StealthView>('/api/browser-stealth').then((v) => { setOn(v.on); setHidden(!!v.hidden) }).catch(() => setOn(false))
  }, [])
  const toggle = async () => {
    const next = !on
    setBusy(true)
    try {
      const res = await hub.rest<{ ok: boolean; on: boolean; bots: number; failed: string[] }>('/api/browser-stealth', { on: next })
      setOn(res.on)
      if (res.ok) say(next ? `Stealth browsing on for ${res.bots} bot${res.bots === 1 ? '' : 's'}` : 'Stealth browsing off')
      else say(`Set for ${res.bots} bot${res.bots === 1 ? '' : 's'}, ${res.failed.length} failed (${res.failed.join(', ')})`)
    } catch (e) {
      say((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="notify-device card">
      <Globe size={18} />
      <div className="notify-device-text">
        <strong>Make the bots’ browser harder for shops to detect</strong>
        <small>
          Lets shops like Noon, Namshi and Zara load for the bots.{hidden ? ' No window on your screen.' : ''} Starts with the next page a bot opens.
        </small>
      </div>
      <button className="switch" role="switch" aria-checked={on ?? false} aria-label="Stealth browsing" disabled={busy || on === null}
        onClick={() => void toggle()} />
    </div>
  )
}
