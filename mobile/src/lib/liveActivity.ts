/**
 * Keeps the Live Activity (KHA-103) in step with the Threads list while the app runs. No push (free Apple account):
 * when you leave the app, a background download waits for the bot's turn to end and wakes the app to close the
 * activity (lib/liveWait). Only when the PC can't be reached does it go stale and say to open the app.
 */
import { useEffect, useRef } from 'react'
import { AppState, Platform } from 'react-native'
import { endLive, showLive, type LiveWork } from '../../modules/ghost-live'
import { actionChoices } from '@shared/lib/tasks'
import { useApprovals } from './approvals'
import type { BotTask } from '@shared/lib/tasks'
import type { Bot } from '@shared/types'
import { believable, endedOf, finalOf, oldestAsk, pickLive, sameWork } from './livePick'
import { startLiveWait, stopLiveWait } from './liveWait'
import { isWorking, workMode } from '@shared/lib/workMode'
import { profileOf } from './threads'
import { useGroove } from './store'

/** At most one update this often: the live line changes with every step. */
const THROTTLE_MS = 1500
/** While something works, refresh this often so the activity doesn't go stale while the app is open. */
const HEARTBEAT_MS = 60 * 1000
/** The native end shows a check for 4 s before it closes the activity. iOS may freeze the app during it shortly after
 *  you leave, and the check would stay in the island: then it closes at once instead. */
const CHECK_MS = 6000
const FREEZE_MS = 30 * 1000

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
  const endedAt = useRef(0)
  const leftAt = useRef(0)
  const latest = useRef({ tasks, bots })
  latest.current = { tasks, bots }

  // Leftovers from a run the phone ended: cleared once the list is known.
  const cleared = useRef(false)

  useEffect(() => {
    if (Platform.OS !== 'ios' || !ready) return
    const flush = () => {
      timer.current = null
      const { tasks, bots: all } = latest.current
      const chats = useGroove.getState().chats
      const prev = sent.current
      const away = AppState.currentState !== 'active'
      const list = believable(tasks, (key) => !!chats[key]?.loaded, prev?.chat)
      if (!list) return
      const next = pickLive(list, all, seen, Date.now(), (key) => chats[key]?.todos,
        oldestAsk(useApprovals.getState().list, askLabels), (key) => workMode(chats[key]))
      // iOS starts no activity while the app is away, and one that just ended must not come back. Leftovers may go.
      if (away && !prev && (next || cleared.current)) return
      if (!next) {
        if (prev) {
          endedAt.current = Date.now()
          void endLive(away ? null : finalOf(prev, list))
        } else if (!cleared.current) void endLive(null)
        cleared.current = true
        sent.current = null
        stopLiveWait()
        return
      }
      cleared.current = true
      if (sameWork(prev, next)) return
      sent.current = next
      lastAt.current = Date.now()
      void showLive(next)
      if (away) waitForEnd()
    }
    const wait = Math.max(0, THROTTLE_MS - (Date.now() - lastAt.current))
    if (!timer.current) timer.current = setTimeout(flush, wait)
  }, [tasks, bots, ready])

  // Away from the app: the hub tells when the shown bot is done, also with the phone locked.
  const waitForEnd = () => {
    const work = sent.current
    const chat = work ? useGroove.getState().chats[work.chat] : undefined
    const session = chat?.sessionId
    // One that waits for you counts too while its turn runs: you may answer it from the lock screen.
    if (!work || !session || (work.state !== 'working' && !isWorking(chat))) { stopLiveWait(); return }
    startLiveWait(profileOf(work.chat), session, async (state) => {
      // Back in the app: its own list decides.
      if (AppState.currentState === 'active' || sent.current?.chat !== work.chat) return
      const last = sent.current
      sent.current = null
      // Woken from sleep there is time for the check; just after leaving there may not be.
      await endLive(Date.now() - leftAt.current < FREEZE_MS ? null : endedOf(last, state))
    })
  }

  // Heartbeat: re-send the same content to push its stale date forward while the app is open.
  useEffect(() => {
    if (Platform.OS !== 'ios') return
    const beat = setInterval(() => {
      if (sent.current && AppState.currentState === 'active') void showLive(sent.current)
    }, HEARTBEAT_MS)
    // Back in the app the old state isn't sent again: it may be over. The list says so once the chats have loaded.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') { leftAt.current = 0; stopLiveWait(); return }
      if (!leftAt.current) leftAt.current = Date.now()
      if (sent.current) waitForEnd()
      else if (Date.now() - endedAt.current < CHECK_MS) void endLive(null)
    })
    return () => { clearInterval(beat); sub.remove(); stopLiveWait() }
  }, [])

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
}
