/**
 * The live workflow tasks for the Canvas page and the Canvas tab's badge. Rebuilt from every bot's chat
 * (`buildTasks` in the shared app/src/lib/workflow.ts) at most a few times a second while chats change, so a
 * streaming reply doesn't redraw the canvas on every word. `seenAt` is when you last looked at the Canvas:
 * tasks that started after it are the number on the tab.
 */
import { create } from 'zustand'
import { buildTasks, isActive, type FlowTask } from '@shared/lib/workflow'
import { useGroove } from './store'
import { getItem, setItem } from './storage'

const SEEN_KEY = 'ghost.canvasSeenAt'
/** Rebuild at most this often while the Canvas is on screen, and much less often while it isn't (only the tab's
 *  number needs it then), so a streaming reply in a chat costs nothing here. */
const EVERY_MS = 400
const HIDDEN_MS = 3000
let showing = false
/** The Canvas page tells when it is on screen. */
export function setCanvasShowing(on: boolean) {
  showing = on
  if (on) { if (timer) clearTimeout(timer); timer = null; schedule() }
}

interface Flows {
  tasks: FlowTask[]
  seenAt: number
  /** Opening the Canvas reads every task on it. */
  markSeen: () => void
}

export const useFlows = create<Flows>()((set, get) => ({
  tasks: [],
  // Until the stored value loads, nothing counts as new (no badge for old work on first launch).
  seenAt: Number.POSITIVE_INFINITY,
  markSeen: () => {
    const latest = Math.max(Date.now() / 1000, ...get().tasks.map((t) => t.startedAt))
    if (get().seenAt >= latest) return
    set({ seenAt: latest })
    void setItem(SEEN_KEY, String(latest))
  },
}))

/** How many tasks were added since you last opened the Canvas. */
export const useUnseenTasks = () => useFlows((s) => s.tasks.filter((t) => t.startedAt > s.seenAt).length)

let timer: ReturnType<typeof setTimeout> | null = null
let ticker: ReturnType<typeof setInterval> | null = null
function rebuild() {
  timer = null
  const { bots, chats } = useGroove.getState()
  const tasks = buildTasks(bots, chats)
  useFlows.setState({ tasks })
  // Waiting and stale hand-offs change with time alone; re-check now and then while something runs.
  const running = tasks.some((t) => isActive(t.state))
  if (running && !ticker) ticker = setInterval(schedule, 5000)
  if (!running && ticker) { clearInterval(ticker); ticker = null }
}
function schedule() {
  if (!timer) timer = setTimeout(rebuild, showing ? EVERY_MS : HIDDEN_MS)
}

let started = false
/** Start following the chats (once). Called by the main screen. */
export function startFlows() {
  if (started) return
  started = true
  void getItem(SEEN_KEY).then((saved) => {
    const at = Number(saved)
    if (saved && Number.isFinite(at)) useFlows.setState({ seenAt: at })
    else {
      const now = Date.now() / 1000
      useFlows.setState({ seenAt: now })
      void setItem(SEEN_KEY, String(now))
    }
  })
  useGroove.subscribe((s, prev) => { if (s.chats !== prev.chats || s.bots !== prev.bots) schedule() })
  schedule()
}
