/**
 * Functions that stay the same on every draw but always run the newest version. Gestures need this: a gesture that is
 * handed new functions is set up again on the phone, also while your finger is on it. The main screen draws again when a
 * chat has slid away, so a scroll or tap started just then was lost, and the next tap with it (KHA-159).
 */
import { useMemo, useRef } from 'react'

type Calls = Record<string, (...args: never[]) => void>

export function useSteady<T extends Calls>(calls: T): T {
  const latest = useRef(calls)
  latest.current = calls
  return useMemo(() => steady(() => latest.current), [])
}

/** The same, without React: each function looks up the newest one when it is called. */
export function steady<T extends Calls>(now: () => T): T {
  const made = Object.keys(now()).map((name) => [name, (...args: never[]) => now()[name](...args)])
  return Object.fromEntries(made) as T
}
