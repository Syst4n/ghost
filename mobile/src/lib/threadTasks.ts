/**
 * Every visible bot's tasks (the latest request in its chat, and each of its threads), worked out once for the whole
 * app. Before, the main screen, the first page and the thread list each did it again for all threads whenever any chat
 * changed, and redrew with it; with 88 open threads loading at launch the phone took no taps for seconds (KHA-159).
 */
import { create } from 'zustand'
import { warmProfiles } from '@shared/lib/startup'
import { taskOf, threadTaskOf, type BotTask } from '@shared/lib/tasks'
import { loadChat, useGroove } from './store'
import { useApprovals } from './approvals'
import { threadKey, useThreads } from './threads'
import { useTaskDismiss } from './taskDismiss'
import { useThreadStates } from './threadStates'
import { whenIdle } from './idle'
import { keyedCache, sameList, throttled } from './taskCache'

/** At most this often: a change you make shows at once, a stream of loading chats is taken together. */
const EVERY_MS = 300
const BUSY = new Set(['sending', 'thinking', 'streaming', 'stopping'])

const useTaskList = create<{ tasks: BotTask[] }>(() => ({ tasks: [] }))
const cache = keyedCache<BotTask | null>()
/** A working task also changes with time alone (a hand-off nobody answers ends after a while). */
const settled = (task: BotTask | null) => task?.state !== 'working'

function rebuild() {
  const { bots, chats } = useGroove.getState()
  const threads = useThreads.getState().byProfile
  const approvals = useApprovals.getState().list
  const dismissed = useTaskDismiss.getState().keys
  const kept = useThreadStates.getState().states
  const seen = new Set<string>()
  const next = bots.filter((b) => !b.hidden).flatMap((b) => {
    const waiting = approvals.filter((a) => a.profile === b.profile).length
    const own = threads[b.profile] ?? []
    // A hub approval ("send this email?") belongs to the thread that is working, else to the bot's chat.
    const busy = [...own].reverse().find((t) => BUSY.has(chats[threadKey(b.profile, t.id)]?.status ?? 'idle'))
    const list = own.map((t) => {
      const key = threadKey(b.profile, t.id)
      const chat = chats[key]
      const pending = busy?.id === t.id ? waiting : 0
      // Not loaded yet: the state it had last time, so it starts in its own group instead of Waiting.
      const last = chat?.loaded ? undefined : kept[key]
      seen.add(key)
      return cache.get(key, [t.title, t.created, t.done, chat, pending, last], () => {
        const task = threadTaskOf({ key, title: t.title, created: t.created, done: t.done }, chat, pending)
        return last ? { ...task, state: last } : task
      }, settled)!
    })
    seen.add(b.profile)
    const mine = busy ? 0 : waiting
    const main = cache.get(b.profile, [chats[b.profile], mine], () => taskOf(chats[b.profile], mine), settled)
    // "Don't answer" on the bot's own chat takes it off the list until a new message (KHA-89).
    return main && !dismissed.has(main.key) ? [main, ...list] : list
  })
  cache.prune(seen)
  const { tasks } = useTaskList.getState()
  const same = sameList(tasks, next)
  if (same !== tasks) useTaskList.setState({ tasks: same })
}

/** Thread chats waiting in the background queue, so a list change doesn't queue them twice. */
const queued = new Set<string>()
/** Thread chats load in the background, so their state shows in the list and on the dock's badge. Ended and archived
 *  threads load when you open them. Two at a time, each once the phone is idle, so taps always go first (KHA-86). */
function warmThreads() {
  const { bots, chats } = useGroove.getState()
  const threads = useThreads.getState().byProfile
  const keys = bots.flatMap((b) => (threads[b.profile] ?? []).filter((t) => !t.archived && !t.done)
    .sort((x, y) => y.created - x.created).map((t) => threadKey(b.profile, t.id)))
    .filter((key) => !queued.has(key) && !chats[key])
  if (!keys.length) return
  keys.forEach((key) => queued.add(key))
  const quietly = (key: string) => new Promise<void>((done) => { whenIdle(() => void loadChat(key).catch(() => {}).finally(done)) })
  void warmProfiles(keys, quietly, 2).finally(() => keys.forEach((key) => queued.delete(key)))
}

let started = false
/** Start following the chats (once). Called by the main screen. */
export function startThreadTasks() {
  if (started) return
  started = true
  const soon = throttled(rebuild, EVERY_MS)
  useGroove.subscribe((s, was) => {
    if (s.chats !== was.chats || s.bots !== was.bots) soon()
    if (s.bots !== was.bots) warmThreads()
  })
  useThreads.subscribe((s, was) => { if (s.byProfile !== was.byProfile) { soon(); warmThreads() } })
  useApprovals.subscribe(soon)
  useTaskDismiss.subscribe(soon)
  useThreadStates.subscribe(soon)
  rebuild()
  warmThreads()
}

export const useThreadTasks = (): BotTask[] => useTaskList((s) => s.tasks)
/** One value from the tasks; redraws only when that value changes. */
export const useFromTasks = <T,>(pick: (tasks: BotTask[]) => T): T => useTaskList((s) => pick(s.tasks))
