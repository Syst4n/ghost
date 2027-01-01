/**
 * Test builds only: writes down how the chat moves on a real iPhone, to find what makes it jump, and in the whole app
 * which page is open and where it is tapped, to find buttons that stop working. Off unless the bundle was made with
 * EXPO_PUBLIC_CHAT_TRACE=1, so it is in no normal update. Only times, positions and fixed names are kept, never a
 * message or a bot's name, in one file on the phone that is sent nowhere.
 *
 * Read it over the cable: mobile/scripts/read-chat-trace.sh
 */
import { AppState, Platform } from 'react-native'
import { File, Paths } from 'expo-file-system'

export const TRACING = process.env.EXPO_PUBLIC_CHAT_TRACE === '1' && Platform.OS !== 'web'

/** scroll: offset, content height, inset under it. end: the chat asked to go to its end (a: 1 when animated, 2: it follows an answer).
 *  box: the message box's height. field: how many letters are in it, and whether it holds text, a suggestion or nothing.
 *  keys: the keyboard's height as the app was told. place: where the message box really is (top y, height), once it stands still.
 *  rows: messages loaded. inlist: how many of them are in the list, and how many older ones wait.
 *  step: what the self-test (lib/selfTest) does next.
 *  jsgap / uigap: a frame that came late, in ms. route: the page on top, by its file name. touch / lift: a finger, x and
 *  y. press: a round header button by its icon, Send or Stop. */
export type TraceName = 'step' | 'route' | 'touch' | 'lift' | 'press' | 'open' | 'shown' | 'send' | 'field' | 'keys' | 'place' | 'scroll' | 'content' | 'box' | 'rows' | 'inlist' | 'end' | 'drag' | 'still' | 'jsgap' | 'uigap'
export type TraceEntry = [ms: number, name: TraceName, a?: number, b?: number, c?: number, why?: string]

const FILE = 'chat-trace.json'
const KEEP = 20_000
/** At 120 frames a second one frame is 8 ms; from here on at least two were missed at 60. */
export const LATE_MS = 34

let entries: TraceEntry[] = []
let changed = false
let started = false

const round = (n?: number) => (n === undefined ? undefined : Math.round(n * 10) / 10)

export function trace(name: TraceName, a?: number, b?: number, c?: number, why?: string) {
  if (!TRACING) return
  if (entries.length >= KEEP) entries = entries.slice(KEEP / 4)
  entries.push([Math.round(performance.now()), name, round(a), round(b), round(c), why])
  changed = true
  if (!started) start()
}

export const traceUiGap = (ms: number) => trace('uigap', ms)

/** Everything so far in a file of its own, which the next start does not write over. */
export function saveTrace(name: string) {
  if (TRACING) new File(Paths.document, name).write(JSON.stringify(entries))
}

function save() {
  if (!changed) return
  changed = false
  try { new File(Paths.document, FILE).write(JSON.stringify(entries)) } catch (error) { console.warn('Chat trace: not saved', error) }
}

function start() {
  started = true
  let last = performance.now()
  const frame = () => {
    const now = performance.now()
    if (now - last > LATE_MS && AppState.currentState === 'active') trace('jsgap', now - last)
    last = now
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  // Writing the file takes time itself, so it waits for a quiet moment: nothing traced for 2 s, or the app leaving.
  setInterval(() => { const at = entries[entries.length - 1]?.[0] ?? 0; if (performance.now() - at > 2000) save() }, 1000)
  AppState.addEventListener('change', (state) => { last = performance.now(); if (state !== 'active') save() })
}
