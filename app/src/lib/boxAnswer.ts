/**
 * "Show answers in the box" (Settings): after the Ask box sends a question, the main window follows that bot's chat
 * and passes the answer to the box window as it streams (`quick-ask-answer`). The box has no hub connection of
 * its own (components/QuickAsk.tsx), so this is how it sees the answer.
 */
import { answerSoFar } from './quickAsk'
import { useGroove } from './store'

export interface BoxAnswer {
  profile: string
  text: string
  done: boolean
  /** The bot asked for approval or is using the computer: that needs the chat. */
  needsChat: boolean
  error?: string
}

/** Stop following an answer nobody is waiting for any more. */
const GIVE_UP_MS = 15 * 60 * 1000
/** Streaming changes the chat many times a second; the box is told at most this often. */
const SEND_EVERY_MS = 120

let stopWatching: (() => void) | undefined

/** Call just before sending the box's question to `profile`. */
export function watchBoxAnswer(profile: string): void {
  stopWatching?.()
  const start = useGroove.getState().chats[profile]
  const before = new Set((start?.items ?? []).map((item) => item.id))
  const since = Date.now() / 1000 - 2
  let sawWork = false
  let last = ''
  let timer = 0
  let pending: BoxAnswer | undefined

  const flush = () => {
    timer = 0
    if (!pending) return
    const answer = pending
    pending = undefined
    void import('@tauri-apps/api/event').then(({ emitTo }) => emitTo('quick', 'quick-ask-answer', answer)).catch(() => {})
  }
  const tell = (answer: BoxAnswer) => {
    const key = JSON.stringify(answer)
    if (key === last) return
    last = key
    pending = answer
    if (answer.done) {
      if (timer) window.clearTimeout(timer)
      flush()
    } else if (!timer) {
      timer = window.setTimeout(flush, SEND_EVERY_MS)
    }
  }

  const look = () => {
    const chat = useGroove.getState().chats[profile]
    if (!chat) return
    if (chat.status !== 'idle') sawWork = true
    const { text, needsChat } = answerSoFar(chat.items, before, since)
    const error = chat.banner?.kind === 'error' ? chat.banner.text : undefined
    const done = Boolean(error) || (sawWork && chat.status === 'idle')
    tell({ profile, text, done, needsChat, error })
    if (done) stop()
  }

  const offStore = useGroove.subscribe(look)
  const giveUp = window.setTimeout(() => stop(), GIVE_UP_MS)
  const stop = () => {
    offStore()
    window.clearTimeout(giveUp)
    if (stopWatching === stop) stopWatching = undefined
  }
  stopWatching = stop
}
