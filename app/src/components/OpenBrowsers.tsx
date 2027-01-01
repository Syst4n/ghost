import { useEffect, useState } from 'react'
import { AppWindow } from 'lucide-react'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { keptRead, read } from '../lib/settingsReads'

interface OpenBrowser {
  id: string
  name: string
  state: 'waiting' | 'connected' | 'offline'
  code?: string
  mode?: 'off' | 'tabs' | 'all'
  until?: number | null
  tabs?: number | null
}

function describe(b: OpenBrowser): string {
  if (b.state === 'waiting') return `Wants to connect. Allow it if its Ghost Bot button shows the code ${b.code}.`
  if (b.state === 'offline') return 'Not open right now'
  if (b.mode === 'off' || !b.mode) return 'Connected. Bots can’t use it until you turn that on in its toolbar.'
  const what = b.mode === 'all' ? 'Bots can use every tab' : `Bots can use ${b.tabs ?? 0} tab${b.tabs === 1 ? '' : 's'}`
  return b.until ? `${what} until ${new Date(b.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : what
}

/** Settings > Privacy and Security: the owner's own Chrome, Edge or Firefox, connected with the extension in browser-extension/.
 * What bots may use, and for how long, is chosen in that browser, never here. */
export function OpenBrowsers() {
  const say = useGroove((s) => s.say)
  const [rows, setRows] = useState<OpenBrowser[] | null>(() => keptRead<{ browsers: OpenBrowser[] }>('/api/browsers')?.browsers ?? null)
  const [busy, setBusy] = useState('')
  useEffect(() => {
    let gone = false
    let timer = 0
    // The next look waits for the last answer, so a slow hub never gets a pile of them.
    const load = async () => {
      await read<{ browsers: OpenBrowser[] }>('/api/browsers').then((v) => { if (!gone) setRows(v.browsers) }, () => {})
      if (!gone) timer = window.setTimeout(load, 3000)
    }
    void load()
    return () => { gone = true; clearTimeout(timer) }
  }, [])
  const act = async (b: OpenBrowser, action: 'allow' | 'remove') => {
    setBusy(b.id)
    try {
      setRows((await hub.rest<{ browsers: OpenBrowser[] }>('/api/browsers', { id: b.id, action })).browsers)
      say(action === 'allow' ? `${b.name} is connected` : `${b.name} is disconnected`)
    } catch (e) {
      say((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  return (
    <>
      <p className="page-note-line">
        Bots can also use the Chrome, Edge or Firefox you have open, in the tabs you choose. Add the{' '}
        <a href="https://github.com/Syst4n/ghost/tree/main/browser-extension" target="_blank" rel="noreferrer">Ghost Bot extension</a>{' '}
        to that browser and press Connect in it.
      </p>
      {rows?.map((b) => (
        <div className="notify-device card" key={b.id}>
          <AppWindow size={18} />
          <div className="notify-device-text">
            <strong>{b.name}</strong>
            <small>{describe(b)}</small>
          </div>
          {b.state === 'waiting' && <button className="pill-btn" disabled={busy === b.id} onClick={() => void act(b, 'allow')}>Allow</button>}
          <button className="pill-btn" disabled={busy === b.id} onClick={() => void act(b, 'remove')}>
            {b.state === 'waiting' ? 'Refuse' : 'Disconnect'}
          </button>
        </div>
      ))}
    </>
  )
}
