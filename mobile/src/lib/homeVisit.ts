/**
 * Home shows this visit's messages. iOS may close Ghost Bot in the background to free memory, and opening it again
 * from the app switcher then started a new visit on an empty Home (KHA-54). The visit is kept for a while instead,
 * so coming back shows the same chat, with older messages still shown if they were.
 */
import { Platform } from 'react-native'
import * as SecureStore from 'expo-secure-store'

const KEY = 'homeVisit'
/** Back within this long counts as the same visit. */
const RESUME_MS = 30 * 60 * 1000

export interface HomeVisit { started: number; history: boolean }

function read(): (HomeVisit & { at: number }) | null {
  try {
    const raw = Platform.OS === 'web' ? globalThis.localStorage?.getItem(KEY) : SecureStore.getItem(KEY)
    const v = raw ? JSON.parse(raw) : null
    return v && typeof v.started === 'number' && typeof v.at === 'number' ? { started: v.started, history: !!v.history, at: v.at } : null
  } catch {
    return null
  }
}

/** The visit to show now: the last one when the app was away for less than half an hour, else a new one. */
export function resumeVisit(nowMs = Date.now()): HomeVisit {
  const last = read()
  if (last && nowMs - last.at < RESUME_MS && last.at <= nowMs) return { started: last.started, history: last.history }
  return { started: nowMs / 1000, history: false }
}

export function saveVisit(visit: HomeVisit): void {
  const raw = JSON.stringify({ ...visit, at: Date.now() })
  try {
    if (Platform.OS === 'web') globalThis.localStorage?.setItem(KEY, raw)
    else SecureStore.setItem(KEY, raw)
  } catch {
    /* not kept: the next launch starts a new visit */
  }
}
