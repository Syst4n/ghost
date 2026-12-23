/**
 * Wakes the app when a bot finishes while the iPhone is locked or in another app, so the Live Activity can end.
 * iOS freezes the app a few seconds after you leave it, and a free Apple account has no push. A background download
 * goes on without the app: the hub holds /api/live/wait open until the bot's turn is over (hub live_wait.py), and iOS
 * then wakes the app for up to 25 seconds. Uses expo-file-system, which every installed build has: no new native code.
 */
import { File, Paths, type DownloadTask } from 'expo-file-system'
import { hub } from './hub'

/** How the turn ended; null when it isn't known (the connection was lost for good, or the wait ran out). */
export type LiveEnd = 'done' | 'failed' | 'stopped' | null

let current: { id: string; task: DownloadTask } | null = null

function read(file: File): LiveEnd {
  try {
    const state = (JSON.parse(file.textSync()) as { state?: string }).state
    return state === 'done' || state === 'failed' || state === 'stopped' ? state : null
  } catch {
    return null
  }
}

/** Start waiting for this chat's turn to end. The same chat is waited for once; another one replaces it. */
export function startLiveWait(profile: string, session: string, onEnd: (state: LiveEnd) => Promise<void>): void {
  const id = `${profile}:${session}`
  if (current?.id === id) return
  stopLiveWait()
  const to = hub.request(`/api/live/wait?profile=${encodeURIComponent(profile)}&session=${encodeURIComponent(session)}`)
  if (!to) return
  let mine: { id: string; task: DownloadTask }
  try {
    const task = File.createDownloadTask(to.url, new File(Paths.cache, 'live-wait.json'),
      { headers: to.headers, sessionType: 'background', deferBackgroundSessionCompletion: true })
    mine = { id, task }
  } catch (e) {
    console.warn('Live Activity wait not started', e)
    return
  }
  current = mine
  void (async () => {
    let state: LiveEnd = null
    let finished = false
    try {
      const file = await mine.task.downloadAsync()
      finished = true
      if (file) state = read(file)
    } catch (e) {
      // A PC with an older hub doesn't know the route: the activity goes on as before.
      if (/HTTP \d+/.test(String((e as Error)?.message))) { if (current === mine) current = null; return }
    }
    try {
      // Stopped or replaced meanwhile: the app itself knows better now.
      if (current === mine) { current = null; await onEnd(state) }
    } finally {
      // Lets iOS put the app back to sleep.
      if (finished) await mine.task.acknowledgeBackgroundCompletionAsync().catch(() => {})
    }
  })().catch((e) => console.warn('Live Activity wait failed', e))
}

export function stopLiveWait(): void {
  const was = current
  current = null
  try {
    was?.task.cancel()
  } catch { /* already over */ }
}
