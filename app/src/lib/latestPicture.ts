/** The newest picture of a live view, kept outside the screen's own state so that a new one redraws only the picture. */
export interface Picture { uri: string; n?: number }

export interface LatestPicture {
  get: () => Picture | null
  put: (picture: Picture | null) => void
  listen: (tell: () => void) => () => void
}

export function latestPicture(): LatestPicture {
  let now: Picture | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => now,
    put: (picture) => { now = picture; listeners.forEach((tell) => tell()) },
    listen: (tell) => { listeners.add(tell); return () => { listeners.delete(tell) } },
  }
}

/** The same size object as before when nothing changed, so the screen around the picture isn't drawn again. */
export function sameSize<T extends { w: number; h: number }>(before: T | null, next: T): T {
  return before && before.w === next.w && before.h === next.h ? before : next
}
