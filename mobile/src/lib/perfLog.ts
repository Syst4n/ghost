/**
 * What the phone itself measures about its speed (KHA-159): how long the app held still, and how long a tap took to
 * show its screen. The simulator on a Mac hides most of it. Kept in one small file on this phone and sent nowhere: only
 * times and fixed screen names (lib/perfRules.ts), never a message, a title or a bot's name.
 *
 * Read it over the cable: mobile/scripts/read-perf-log.sh
 */
import { AppState, Platform, type GestureResponderEvent } from 'react-native'
import { File, Paths } from 'expo-file-system'
import { APP_VERSION } from '@shared/lib/releases'
import { KEEP, STALL_MS, TICK_MS, isStall, isTap, tapToScreen, type PerfEntry, type PerfScreen, type Touch } from './perfRules'

const FILE = 'perf-log.json'
/** Written at most this often, and when the app leaves the screen. */
const SAVE_EVERY_MS = 15_000

let entries: PerfEntry[] = []
let screen: PerfScreen = 'start'
let touch: Touch | null = null
let changed = false
let started = false

function add(entry: Omit<PerfEntry, 'at'>) {
  entries = [...entries.slice(-(KEEP - 1)), { at: Math.round(Date.now() / 1000), ...entry }]
  changed = true
}

function save() {
  if (!changed) return
  changed = false
  try {
    new File(Paths.document, FILE).write(JSON.stringify({ version: APP_VERSION, stallMs: STALL_MS, entries }))
  } catch (error) {
    console.warn('Speed log: not saved', error)
  }
}

async function read() {
  try {
    const file = new File(Paths.document, FILE)
    if (!file.exists) return
    const before = JSON.parse(await file.text()) as { entries?: PerfEntry[] }
    entries = [...(before.entries ?? []), ...entries].slice(-KEEP)
  } catch (error) {
    console.warn('Speed log: the old one could not be read', error)
  }
}

/** A new screen is up. Counts from the finger lifting to the first frame after the new screen was drawn. */
export function screenShown(next: PerfScreen) {
  if (next === screen) return
  const from = screen
  screen = next
  const tapped = touch
  touch = null
  if (!started || !tapped) return
  requestAnimationFrame(() => {
    const ms = tapToScreen(tapped, performance.now())
    if (ms !== null) add({ kind: 'tap', from, screen: next, ms })
  })
}

let under: PerfScreen = 'threads'
/** A page over the main screen (Settings, a routine...) opened or closed. */
export function sheetShown(open: boolean) {
  if (open && screen !== 'sheet') { under = screen; screenShown('sheet') }
  else if (!open && screen === 'sheet') screenShown(under)
}

/** On the app's outermost view: sees every touch without taking any. */
export const touchWatch = {
  onTouchStart: (e: GestureResponderEvent) => {
    touch = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, down: performance.now(), up: 0 }
  },
  onTouchEnd: (e: GestureResponderEvent) => {
    if (touch) touch = isTap(touch, e.nativeEvent.pageX, e.nativeEvent.pageY) ? { ...touch, up: performance.now() } : null
  },
  // iOS took the finger over for its own swipe back: not a tap. Counted from the first touch, the whole swipe and its
  // slide used to look like a page that took 0.8 s to close (KHA-159).
  onTouchCancel: () => { touch = null },
}

/** Notices when the app could not answer for a while: a timer that should come every TICK_MS came late. */
export function startPerfLog() {
  if (started || Platform.OS === 'web') return
  started = true
  void read()
  let last = performance.now()
  setInterval(() => {
    const now = performance.now()
    const late = now - last - TICK_MS
    last = now
    if (AppState.currentState === 'active' && isStall(late)) add({ kind: 'stall', screen, ms: Math.round(late) })
  }, TICK_MS)
  setInterval(save, SAVE_EVERY_MS)
  AppState.addEventListener('change', (state) => {
    // iOS stops the timers while the app is away: that time is not a freeze.
    last = performance.now()
    if (state !== 'active') save()
  })
}
