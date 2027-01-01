/**
 * Scrolling a chat to its newest message, one smooth move at a time. iOS starts every animated scroll from standing
 * still, so asking again while one was running stopped it and began anew: after a send the chat crept down in four
 * short starts, 100 points in 0.7 s (measured on Owner's iPhone, 30 Dec 2026). Now a request during a move waits for its
 * end, and goes on only if there is something left to show.
 */
/** iOS takes about 0.3 s. Should its "finished" get lost, the next request waits no longer than this. */
export const GLIDE_MAX_MS = 600
/** Rows measured on the way make the chat longer, so a move can end short of the newest message: it goes on by itself,
 *  this often at most (the arrow stopped 427 points short on Owner's iPhone, 30 Dec 2026). */
const GO_ON = 2
/** A "finished" this soon belongs to something that moved the list before. */
const TOO_SOON_MS = 100

export function createGlide({ start, left, now = Date.now }: { start: (why?: string) => void | false; left: () => number; now?: () => number }) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let began = 0
  let next: { why?: string } | undefined
  let more = 0

  const clear = () => { clearTimeout(timer); timer = undefined }
  function to(why?: string) {
    if (timer) { next = { why }; return }
    more = GO_ON
    go(why)
  }
  function go(why?: string) {
    // false: something else makes this move (lib/chase), nothing to wait for.
    if (start(why) === false) return
    // Already there: iOS does nothing and says nothing, so there is nothing to wait for.
    if (left() < 1) return
    wait()
  }
  const wait = () => { clearTimeout(timer); began = now(); timer = setTimeout(() => end(), GLIDE_MAX_MS) }
  function end(arrived = false) {
    clear()
    const wanted = next
    next = undefined
    if (left() < 1) return
    if (wanted) to(wanted.why)
    else if (arrived && more-- > 0) go('short')
  }
  return {
    to,
    /** iOS says the list stands still. */
    still: () => { if (timer && now() - began >= TOO_SOON_MS) end(true) },
    /** From far up the move itself starts only once the rows on the way are drawn: count from here. */
    under: () => { if (timer) wait() },
    /** A finger on the list, or a jump: the move is over and nothing waits. */
    stop: () => { clear(); next = undefined },
    moving: () => !!timer,
  }
}
