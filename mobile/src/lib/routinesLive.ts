/** Every bot's routines, live on the phone (KHA-164): the Routines tab, the number on it, and a bot's own routines. */
import { useEffect } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { AppState } from 'react-native'
import { create } from 'zustand'
import { packRoutines, ROUTINES_KEY, unpackRoutines } from '@shared/lib/lastKnown'
import { readAgain, routinesState, type RoutinesState } from '@shared/lib/routinesPage'
import { hub } from './hub'
import { useGroove } from './store'

export const useRoutines = create<RoutinesState>()((set, get) => routinesState((path, body) => hub.rest(path, body), set, get,
  undefined, () => hub.isOpen && AppState.currentState !== 'background'))

/** The computer the list on screen came from. */
let shownFrom = ''
const notKept = (error: unknown) => console.warn('Routines: last list not kept', error)
// The last list shows at once on the next start, also while the computer is busy (KHA-159). Another computer, or none:
// nothing of the last one's stays.
hub.onConnection((state) => {
  if (state === 'demo') {
    useRoutines.setState({ data: null, late: false })
    void AsyncStorage.removeItem(ROUTINES_KEY).catch(notKept)
    return
  }
  const { base } = hub
  if (!base || shownFrom === base) return
  shownFrom = base
  useRoutines.setState({ data: null, late: false })
  void AsyncStorage.getItem(ROUTINES_KEY).then((text) => {
    const data = unpackRoutines(text, base)
    if (data && shownFrom === hub.base && !useRoutines.getState().data) useRoutines.setState({ data })
  }).catch(notKept)
})
let keptText = ''
useRoutines.subscribe((s, old) => {
  if (!s.data || s.data === old.data || hub.demo || !hub.base) return
  const text = packRoutines(s.data, hub.base)
  if (text === keptText) return
  keptText = text
  void AsyncStorage.setItem(ROUTINES_KEY, text).catch(notKept)
})

/** Reads the list now and again while the app is open: often with the tab in view, now and then for its number. */
export function useRoutineReads(often: boolean) {
  const live = useGroove((s) => s.conn === 'open' || s.conn === 'demo')
  useEffect(() => {
    if (!live) return
    let gone = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = async () => {
      clearTimeout(timer)
      if (AppState.currentState !== 'background') await useRoutines.getState().load()
      clearTimeout(timer)
      if (!gone) timer = setTimeout(read, often ? readAgain(useRoutines.getState().data) : 5 * 60_000)
    }
    void read()
    const wake = AppState.addEventListener('change', (state) => { if (state === 'active') void read() })
    // A run just started: look again soon, not in a minute.
    const stop = often ? useRoutines.subscribe((s, old) => {
      if (s.data !== old.data && readAgain(s.data) < readAgain(old.data)) { clearTimeout(timer); timer = setTimeout(read, readAgain(s.data)) }
    }) : () => {}
    return () => { gone = true; stop(); clearTimeout(timer); wake.remove() }
  }, [live, often])
}
