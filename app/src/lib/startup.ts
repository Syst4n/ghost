/** A few parallel reads keep one slow bot from holding up the rest of startup. */
export async function warmProfiles(profiles: string[], load: (profile: string) => Promise<unknown>, at = 3) {
  const queue = profiles.values()
  const worker = async () => {
    for (const profile of queue) await load(profile).catch(() => {})
  }
  await Promise.all(Array.from({ length: Math.min(at, profiles.length) }, worker))
}

/** Loads many things in the background, `at` a time and each key once, after `ready`. Asking for hundreds of threads in one go kept
 *  the chat on screen waiting for seconds on every start (KHA-159). */
export function trickle(load: (key: string) => Promise<unknown>, ready: () => Promise<unknown>, at = 3): (keys: string[]) => void {
  const waiting = new Set<string>()
  let running = false
  const run = async () => {
    await ready().catch(() => {})
    const worker = async () => {
      for (const key of waiting) {
        waiting.delete(key)
        await load(key).catch(() => {})
      }
    }
    await Promise.all(Array.from({ length: at }, worker))
    running = false
  }
  return (keys) => {
    for (const key of keys) waiting.add(key)
    if (running || !waiting.size) return
    running = true
    void run()
  }
}
