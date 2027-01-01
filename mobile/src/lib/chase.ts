/**
 * Keeps the end of an answer in view while it is written. Lines come in every 0.2 s or so, and a new iOS scroll for each
 * made the chat stop about three times a second (measured on Owner's iPhone, 30 Dec 2026): each one starts from standing
 * still and ends there. This is one move that follows an end which itself moves on: it keeps its speed when a line comes
 * in and comes to rest only when the text does. A spring without bounce, so it never runs past the last line.
 */
/** How tightly it follows, per second: at reading pace the chat is about one line behind. */
export const PULL = 9
/** A late frame moves on by no more than this, so a busy moment is not made up for in one jump. */
export const FRAME_MAX_MS = 50

/** One step: where the chat is, its speed (points a second), where the end is, and the seconds since the last step. */
export function chaseStep(at: number, speed: number, end: number, seconds: number): { at: number; speed: number } {
  'worklet'
  const off = at - end
  const push = (speed + PULL * off) * seconds
  const fade = Math.exp(-PULL * seconds)
  return { at: end + (off + push) * fade, speed: (speed - PULL * push) * fade }
}

/** Where the chat really is, before the next step. Something else can move it meanwhile: the message box growing a line
 *  pushed it 22 points up, and the next step pulled it back (30 Dec 2026). `seen` is the last position iOS told, which
 *  may still be the one before our last step. */
export function whereNow(at: number, before: number, seen: number): number {
  'worklet'
  return Math.abs(seen - at) > 1.5 && Math.abs(seen - before) > 1.5 ? seen : at
}

export function createChase({ from, end, move, free, now = () => performance.now(), frame = requestAnimationFrame, drop = cancelAnimationFrame }: {
  from: () => number
  end: () => number
  move: (y: number) => void
  /** False while a finger or something else holds the list. */
  free: () => boolean
  now?: () => number
  frame?: (fn: () => void) => number
  drop?: (id: number) => void
}) {
  let id: number | undefined
  let at = 0
  let speed = 0
  let last = 0
  const stop = () => { if (id !== undefined) drop(id); id = undefined }
  function step() {
    id = undefined
    if (!free()) return
    const t = now()
    const target = Math.max(0, end())
    ;({ at, speed } = chaseStep(at, speed, target, Math.min(t - last, FRAME_MAX_MS) / 1000))
    last = t
    if (Math.abs(target - at) < 0.5 && Math.abs(speed) < 5) { move(target); return }
    move(at)
    id = frame(step)
  }
  return {
    /** Follow the end from here; does nothing when it already does. */
    go: () => {
      if (id !== undefined || !free()) return
      at = from()
      speed = 0
      last = now()
      id = frame(step)
    },
    stop,
    running: () => id !== undefined,
  }
}
