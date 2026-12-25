/** Pure helpers for lib/updates (kept free of React Native so mobile/tests can run them in plain Node). */

/** True when `offered` ("0.3.8") is a later version than `running` ("0.3.7"). Unknown versions count as newer. */
export function isNewerVersion(offered: string | undefined, running: string | undefined): boolean {
  if (!offered || !running) return true
  const parts = (v: string) => v.replace(/^v/, '').split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : NaN))
  const a = parts(offered)
  const b = parts(running)
  if (a.some(Number.isNaN) || b.some(Number.isNaN)) return offered !== running
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d) return d > 0
  }
  return false
}

/** A rebuilt bundle can be newer than the installed bundle even when both share a release version (KHA-133). Only for a
 *  phone that already runs an update from the hub: a fresh build (`embedded`) holds the release the hub offers, though the
 *  hub packed it a little later, so there only a later version counts (KHA-56). */
export function canOfferUpdate(
  offered: string | undefined,
  running: string | undefined,
  offeredAt: number,
  runningAt: number,
  embedded: boolean,
): boolean {
  if (isNewerVersion(offered, running)) return true
  return !embedded && !!offered && offered === running && runningAt > 0 && offeredAt > runningAt
}
