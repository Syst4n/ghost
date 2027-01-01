/** The self-test's made-up messages in a chat (components/SelfTest): which rows are its own, and whether something real
 *  came into that chat meanwhile. Pure, tested in plain Node. */
interface Row { id: string }
interface Chat { items: Row[]; status: string; liveId?: string }

/** The rows a made-up step put in. */
export const added = (before: Row[], after: Row[]): string[] => {
  const had = new Set(before.map((r) => r.id))
  return after.filter((r) => !had.has(r.id)).map((r) => r.id)
}

/** Has the chat changed since the test's own last step? Then something real is in it, and the test must let go. */
export const taken = (mine: Chat, now: Chat | undefined): boolean =>
  !now || now.items !== mine.items || now.status !== mine.status || now.liveId !== mine.liveId

/** The chat without the made-up rows. Everything else stays, also what came in during the test. */
export const without = <T extends Row>(items: T[], made: Set<string>): T[] => items.filter((r) => !made.has(r.id))
