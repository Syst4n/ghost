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
