import { trickle } from './startup'
import { loadChat, useGroove } from './store'

const OPEN_CHAT_WAIT_MS = 10_000
/** The chat on screen first; the threads don't wait longer than this for it. */
const openChatLoaded = () => new Promise<void>((done) => {
  const isLoaded = () => { const s = useGroove.getState(); return Boolean(s.chats[s.active]?.loaded) }
  if (isLoaded()) return done()
  const finish = () => { off(); clearTimeout(timer); done() }
  const off = useGroove.subscribe(() => { if (isLoaded()) finish() })
  const timer = setTimeout(finish, OPEN_CHAT_WAIT_MS)
})
/** Thread chats, loaded in the background a few at a time: the thread cards and the Tasks badge fill in from them. */
export const warmThreads = trickle(async (key) => { if (!useGroove.getState().chats[key]) await loadChat(key) }, openChatLoaded)
