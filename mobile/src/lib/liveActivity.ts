/**
 * Keeps the Live Activity (KHA-103) in step with the Threads list while the app runs. No push (free Apple account):
 * when the app is closed for good, the activity goes stale after a few minutes and says to open the app.
 */
import { useEffect, useRef } from 'react'
import { AppState, Platform } from 'react-native'
import { endLive, showLive, type LiveWork } from '../../modules/ghost-live'
import { actionChoices } from '@shared/lib/tasks'
import { useApprovals } from './approvals'
import type { BotTask } from '@shared/lib/tasks'
import type { Bot } from '@shared/types'
import { finalOf, oldestAsk, pickLive, sameWork } from './livePick'
import { workMode } from '@shared/lib/workMode'
import { useGroove } from './store'

/** At most one update this often: the live line changes with every step. */
const THROTTLE_MS = 1500
/** While something works, refresh this often so the activity doesn't go stale while the app is open. */
const HEARTBEAT_MS = 60 * 1000

const seen = new Map<string, number>()

/** The buttons' words for a hub approval, as the app's own cards say them. */
function askLabels(kind: string) {
  const [yes, no] = actionChoices(kind === 'send' || kind === 'buy' || kind === 'delete' ? kind : 'other')
  return { allow: yes.label, deny: no.label }
}

export function useLiveActivity(tasks: BotTask[], bots: Bot[], ready: boolean) {
  const sent = useRef<LiveWork | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastAt = useRef(0)
  const latest = useRef({ tasks, bots })
  latest.current = { tasks, bots }

  // Leftovers from a run the phone ended: cleared once the list is known.
  const cleared = useRef(false)

  useEffect(() => {
    if (Platform.OS !== 'ios' || !ready) return
    const flush = () => {
      timer.current = null
      const { tasks: list, bots: all } = latest.current
      const chats = useGroove.getState().chats
      const next = pickLive(list, all, seen, Date.now(), (key) => chats[key]?.todos,
        oldestAsk(useApprovals.getState().list, askLabels), (key) => workMode(chats[key]))
      const prev = sent.current
      if (!next) {
        if (prev) void endLive(finalOf(prev, list))
        else if (!cleared.current) void endLive(null)
        cleared.current = true
        sent.current = null
        return
      }
      cleared.current = true
      if (sameWork(prev, next)) return
      sent.current = next
      lastAt.current = Date.now()
      void showLive(next)
    }
    const wait = Math.max(0, THROTTLE_MS - (Date.now() - lastAt.current))
    if (!timer.current) timer.current = setTimeout(flush, wait)
  }, [tasks, bots, ready])

  // Heartbeat: re-send the same content to push its stale date forward while the app is open.
  useEffect(() => {
    if (Platform.OS !== 'ios') return
    const beat = setInterval(() => {
      if (sent.current && AppState.currentState === 'active') void showLive(sent.current)
    }, HEARTBEAT_MS)
    // Back in the app: send the current state at once (it may have changed while the app slept).
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active' && sent.current) void showLive(sent.current) })
    return () => { clearInterval(beat); sub.remove() }
  }, [])

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
}
