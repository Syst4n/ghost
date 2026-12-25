/**
 * Keeps work that didn't change (24 Dec 2026, KHA-159). With 153 threads, every chat that loaded in the background
 * recalculated and redrew all of them, and the phone took no taps for seconds. Free of React Native: tests run it in Node.
 */

/** Remembers one value per key, made again only when one of its inputs is another object or value than last time. */
export function keyedCache<T>() {
  const kept = new Map<string, { deps: readonly unknown[]; value: T }>()
  return {
    get(key: string, deps: readonly unknown[], make: () => T, keep: (value: T) => boolean = () => true): T {
      const had = kept.get(key)
      if (had && had.deps.length === deps.length && had.deps.every((d, i) => Object.is(d, deps[i]))) return had.value
      const value = make()
      if (keep(value)) kept.set(key, { deps, value })
      else kept.delete(key)
      return value
    },
    /** Forgets every key not in `keys`, so deleted threads don't stay in memory. */
    prune(keys: ReadonlySet<string>) {
      for (const key of [...kept.keys()]) if (!keys.has(key)) kept.delete(key)
    },
  }
}

/** The old list when nothing in it changed, so whoever draws it doesn't draw again. */
export function sameList<T>(before: T[], after: T[]): T[] {
  return before.length === after.length && before.every((x, i) => x === after[i]) ? before : after
}

/** New rows, but each one that says the same as before stays the same object (the PC re-sends the bots every 20 s). */
export function keepSame<T>(before: T[], after: T[], keyOf: (x: T) => string): T[] {
  const old = new Map(before.map((x) => [keyOf(x), x]))
  return sameList(before, after.map((x) => {
    const had = old.get(keyOf(x))
    return had && JSON.stringify(had) === JSON.stringify(x) ? had : x
  }))
}

/** Runs `work` at once, then at most every `ms`: calls in between end in one run at the end. */
export function throttled(work: () => void, ms: number): () => void {
  let last = -Infinity
  let timer: ReturnType<typeof setTimeout> | undefined
  const run = () => { timer = undefined; last = Date.now(); work() }
  return () => { if (!timer) timer = setTimeout(run, Math.max(0, last + ms - Date.now())) }
}
