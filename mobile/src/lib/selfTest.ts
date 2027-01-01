/**
 * Test builds made with EXPO_PUBLIC_CHAT_SELFTEST only: the app tests its own chat on the real iPhone, so nobody has to
 * go through a list of taps (Owner, 30 Dec 2026). The open chat and its message box hand over what a finger can do here;
 * components/SelfTest does the steps, and lib/chatTrace writes down what happens.
 */
import { TRACING } from './chatTrace'

export const SELF_TEST = TRACING ? process.env.EXPO_PUBLIC_CHAT_SELFTEST ?? '' : ''

export interface ChatHands {
  key: string
  /** A finger comes down on the messages. */
  grab: () => void
  /** One flick, moved by iOS itself, so the app has to keep up as with a real one. */
  flick: (points: number) => Promise<void>
  arrow: () => void
}
/** `playing`: made-up messages are in a chat right now, so what the app shows must not be saved for the next start. */
export const hands: { chat: ChatHands | null; type: ((key: string, text: string) => void) | null; playing: boolean } = { chat: null, type: null, playing: false }

/** `groovebot://chat-test` runs it once more; the Mac on the cable opens that link, so nobody has to touch the phone. */
let again: (() => void) | null = null
let asked = false
export function askSelfTest(): void { if (again) again(); else asked = true }
export function onSelfTestAsked(run: () => void): () => void {
  again = run
  if (asked) { asked = false; run() }
  return () => { if (again === run) again = null }
}

/** Two lines in the message box, and a long answer in the app's own words. Nothing of it goes to a bot. */
export const TWO_LINES = '[test] A made-up message that is long enough to need two lines.'
export const PIECES = Array.from({ length: 14 }, (_, i) => (i % 5 === 4
  ? `**Part ${i + 1}**\n\n- A first made-up point\n- A second one, a little longer than the first\n- A third\n\n`
  : `This is made-up paragraph ${i + 1} of a test the app runs by itself. It has a few sentences, so that it takes several lines on the screen. Nothing in it was written by a bot.\n\n`))
  .join('').match(/\S+\s*/g) ?? []
