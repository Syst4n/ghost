/**
 * The ring a light runs along while a bot browses (KHA-155). It follows the bot's own shape: a circle cut through the
 * corners of every shape that isn't round (Owner, 24 Dec 2026). The shape's outline is wrapped tightly (no dents)
 * and moved outward by the same gap all the way round, so it never touches the bot. Pure, tested in plain Node.
 */

export type Pt = [number, number]
const PER_CURVE = 14
const ANGLES = 180
/** Points along the finished ring, evenly spaced, so the light keeps one speed. */
export const RING_POINTS = 90

/** Points along an avatar path (absolute and relative M L H V C S Z, all the shapes use). */
export function outline(path: string): Pt[] {
  const out: Pt[] = []
  let x = 0, y = 0, cx = 0, cy = 0
  for (const [, cmd, raw] of path.matchAll(/([MLHVCSZ])([^MLHVCSZ]*)/gi)) {
    const n = (raw!.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number)
    const up = cmd!.toUpperCase()
    const rel = cmd !== up
    const step = up === 'C' ? 6 : up === 'S' ? 4 : up === 'H' || up === 'V' ? 1 : 2
    if (up === 'Z') continue
    for (let i = 0; i + step <= n.length; i += step) {
      const ox = rel ? x : 0, oy = rel ? y : 0
      const a = n.slice(i, i + step)
      if (up === 'C' || up === 'S') {
        const [x1, y1] = up === 'C' ? [ox + a[0]!, oy + a[1]!] : [2 * x - cx, 2 * y - cy]
        const [x2, y2, x3, y3] = a.slice(-4).map((v, k) => v + (k % 2 ? oy : ox)) as [number, number, number, number]
        for (let k = 1; k <= PER_CURVE; k++) {
          const t = k / PER_CURVE, u = 1 - t
          const mixed = (p0: number, p1: number, p2: number, p3: number) => u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3
          out.push([mixed(x, x1, x2, x3), mixed(y, y1, y2, y3)])
        }
        ;[cx, cy, x, y] = [x2, y2, x3, y3]
        continue
      }
      if (up === 'H') x = ox + a[0]!
      else if (up === 'V') y = oy + a[0]!
      else [x, y] = [ox + a[0]!, oy + a[1]!]
      ;[cx, cy] = [x, y]
      out.push([x, y])
    }
  }
  return out
}

const turned = (points: Pt[], deg: number): Pt[] => {
  const r = (deg * Math.PI) / 180
  return points.map(([x, y]) => [50 + (x - 50) * Math.cos(r) - (y - 50) * Math.sin(r), 50 + (x - 50) * Math.sin(r) + (y - 50) * Math.cos(r)])
}

/** `count` points evenly spaced along a closed line, starting at its first point. */
function even(line: Pt[], count: number): Pt[] {
  const closed = [...line, line[0]!]
  const at = closed.reduce<number[]>((d, p, i) => [...d, i ? d[i - 1]! + Math.hypot(p[0] - closed[i - 1]![0], p[1] - closed[i - 1]![1]) : 0], [])
  const total = at[at.length - 1]!
  return Array.from({ length: count }, (_, k) => {
    const want = (total * k) / count
    const i = Math.max(1, at.findIndex((d) => d >= want))
    const f = (want - at[i - 1]!) / (at[i]! - at[i - 1]! || 1)
    const [a, b] = [closed[i - 1]!, closed[i]!]
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
  })
}

/** The ring around a shape's path, `gap` outside it, clockwise from the top, in the avatar's 0..100 units. No path: a
 *  photo, which is round. */
export function ringFor(path: string | null, tilt: number, gap: number): Pt[] {
  if (path === null) return Array.from({ length: RING_POINTS }, (_, k) => {
    const a = (2 * Math.PI * k) / RING_POINTS
    return [50 + (50 + gap) * Math.sin(a), 50 - (50 + gap) * Math.cos(a)]
  })
  const body = turned(outline(path), tilt)
  const wrapped = Array.from({ length: ANGLES }, (_, k): Pt => {
    const a = (2 * Math.PI * k) / ANGLES
    const [nx, ny] = [Math.sin(a), -Math.cos(a)]
    const far = body.reduce((best, p) => (p[0] * nx + p[1] * ny > best[0] * nx + best[1] * ny ? p : best))
    return [far[0] + nx * gap, far[1] + ny * gap]
  })
  return even(wrapped, RING_POINTS)
}

export const ringPath = (points: Pt[]) => `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`
