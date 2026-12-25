/** Every bot's routines, live for the PC/Mac/web app (KHA-164): the window, its number in the side column and the bot's panel. */
import { useEffect } from 'react'
import { create } from 'zustand'
import { hub } from './hub'
import { useGroove } from './store'
import { packRoutines, ROUTINES_KEY, unpackRoutines } from './lastKnown'
import { readAgain, routinesState, type RoutinesState } from './routinesPage'

export const useRoutines = create<RoutinesState>((set, get) => routinesState((path, body) => hub.rest(path, body), set, get,
  (profile, rows) => useGroove.setState((s) => ({ routines: { ...s.routines, [profile]: rows } })), () => hub.canAsk))

// The last list shows at once on the next start, also while the computer is busy (KHA-159).
hub.onConnection((state) => {
  try {
    if (state === 'connecting' && !useRoutines.getState().data) useRoutines.setState({ data: unpackRoutines(localStorage.getItem(ROUTINES_KEY), '') })
    if (state === 'demo' || state === 'unpaired' || state === 'unauthorized') useRoutines.setState({ data: null, late: false })
    if (state === 'unpaired' || state === 'unauthorized') localStorage.removeItem(ROUTINES_KEY)
  } catch { /* storage off */ }
  if (state === 'connecting' && hub.canAsk) void useRoutines.getState().load()
})
useRoutines.subscribe((s, old) => {
  if (!s.data || s.data === old.data || hub.demo) return
  try { localStorage.setItem(ROUTINES_KEY, packRoutines(s.data, '')) } catch { /* storage off or full */ }
})

/** Reads the list now and again while the app is in view: often on the window itself, now and then for the number. */
export function useRoutineReads(often: boolean) {
  const conn = useGroove((s) => s.conn)
  const live = conn === 'open' || conn === 'demo'
  useEffect(() => {
    if (!live) return
    let gone = false
    let timer = 0
    const read = async () => {
      window.clearTimeout(timer)
      if (!document.hidden) await useRoutines.getState().load()
      window.clearTimeout(timer)
      if (!gone) timer = window.setTimeout(read, often ? readAgain(useRoutines.getState().data) : 5 * 60_000)
    }
    const wake = () => { if (!document.hidden) void read() }
    void read()
    document.addEventListener('visibilitychange', wake)
    // A run just started: look again soon, not in a minute.
    const stop = often ? useRoutines.subscribe((s, old) => {
      if (s.data !== old.data && readAgain(s.data) < readAgain(old.data)) { window.clearTimeout(timer); timer = window.setTimeout(read, readAgain(s.data)) }
    }) : () => {}
    return () => { gone = true; stop(); window.clearTimeout(timer); document.removeEventListener('visibilitychange', wake) }
  }, [live, often])
}
