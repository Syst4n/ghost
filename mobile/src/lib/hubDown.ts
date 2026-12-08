/**
 * Whether the link to the PC is really down, for the "Can't reach your PC" notes (Owner, 8 Dec 2026: the
 * "Reconnecting to your PC" note kept popping up; show it only on a real, failed connection).
 * A drop that heals within GRACE_MS (a slow ping, coming back from the background, a Wi-Fi to 5G switch) shows
 * nothing; the hub link retries on its own the whole time.
 */
import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { useGroove } from './store'

const GRACE_MS = 15_000

export function useHubDown(): boolean {
  const conn = useGroove((s) => s.conn)
  const [down, setDown] = useState(false)
  useEffect(() => {
    if (conn !== 'closed') { setDown(false); return }
    let timer = setTimeout(() => setDown(true), GRACE_MS)
    // Back from the background the socket is often stale for a moment: start counting again from then.
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return
      clearTimeout(timer)
      setDown(false)
      timer = setTimeout(() => setDown(true), GRACE_MS)
    })
    return () => { clearTimeout(timer); sub.remove() }
  }, [conn])
  return down
}
