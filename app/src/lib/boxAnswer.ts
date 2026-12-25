/**
 * "Show answers in the box" (Settings): after the Ask box sends a question, the main window follows that bot's chat
 * and passes the answer to the box window as it streams (`quick-ask-answer`). The box has no hub connection of
 * its own (components/QuickAsk.tsx), so this is how it sees the answer.
 */
import { answerSoFar } from './quickAsk'
import { setBoxShowing, useGroove } from './store'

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

/** After the box is put away with the answer already in it, the hub's alert for that answer can still be on its
 * way (it checks the chat a moment after the bot finishes): it stays quiet this long. */
const READ_GRACE_MS = 15 * 1000

let stopWatching: (() => void) | undefined
/** The answer now in the box has finished: you have seen it there. */
let answered = false
let graceTimer = 0
let listening = false

/** The box was put away (shell `groove-box-hidden`): an answer still coming gets its usual alert, one already shown
 * in the box does not. */
function boxHidden() {
  window.clearTimeout(graceTimer)
  if (answered) graceTimer = window.setTimeout(() => setBoxShowing(''), READ_GRACE_MS)
  else setBoxShowing('')
}

function listenForHide() {
  if (listening) return
  listening = true
  void import('@tauri-apps/api/event')
    .then(({ listen }) => listen('groove-box-hidden', boxHidden))
    .catch(() => { listening = false })
}

/** Call just before sending the box's question to `profile`. For a thread the hub just opened and already sent to
 *  (the Ask box through Sauron, KHA-129), pass `opened`: every answer in it counts, even one that came in before this
 *  was called, and a turn that already ended counts as done once it has an answer. */
export function watchBoxAnswer(profile: string, opened?: { since: number }): void {
  stopWatching?.()
  listenForHide()
  window.clearTimeout(graceTimer)
  answered = false
  setBoxShowing(profile)
  const start = useGroove.getState().chats[profile]
  const before = new Set(opened ? [] : (start?.items ?? []).map((item) => item.id))
  const since = opened ? opened.since - 2 : Date.now() / 1000 - 2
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
    const done = Boolean(error) || (chat.status === 'idle' && (sawWork || (Boolean(opened) && Boolean(text))))
    tell({ profile, text, done, needsChat, error })
    if (done) {
      answered = true
      stop()
    }
  }

  const offStore = useGroove.subscribe(look)
  const giveUp = window.setTimeout(() => {
    stop()
    setBoxShowing('')
  }, GIVE_UP_MS)
  const stop = () => {
    offStore()
    window.clearTimeout(giveUp)
    if (stopWatching === stop) stopWatching = undefined
  }
  stopWatching = stop
}
