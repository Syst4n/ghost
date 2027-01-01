/** Sums up a chat trace (src/lib/chatTrace.ts): node scripts/chat-motion.mjs chat-trace.json [--all] [--app]
 *  --all: every event of each send. --app: pages, taps, header buttons and freezes of the whole app, in order. */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const WINDOW_MS = 4000
/** Smaller moves than this (points) can't be seen. */
const SEEN = 2

/** How the chat moved in a list of offsets: how far up and down in all, and how often it turned around. */
export function movement(offsets) {
  let up = 0, down = 0, turns = 0, dir = 0, from = offsets[0] ?? 0
  for (const at of offsets) {
    const step = at - from
    if (Math.abs(step) < SEEN) continue
    if (step > 0) up += step
    else down -= step
    if (dir && Math.sign(step) !== dir) turns++
    dir = Math.sign(step)
    from = at
  }
  return { up: Math.round(up), down: Math.round(down), turns }
}

/** Everything from each `name` until your finger touches the list, the next one, or 4 s. */
export function windows(entries, name) {
  return entries.flatMap((e, i) => {
    if (e[1] !== name) return []
    const rest = entries.slice(i + 1)
    const stop = rest.findIndex((x) => x[0] - e[0] > WINDOW_MS || x[1] === 'drag' || x[1] === name)
    return [{ at: e[0], list: stop < 0 ? rest : rest.slice(0, stop) }]
  })
}

export function summary({ at, list }) {
  const before = list.filter((e) => e[1] === 'scroll')
  const late = (name) => list.filter((e) => e[1] === name).map((e) => e[2])
  const last = before.at(-1)
  return {
    ...movement(before.map((e) => e[2])),
    settled: last ? last[0] - at : 0,
    ends: list.filter((e) => e[1] === 'end').length,
    contentChanges: list.filter((e) => e[1] === 'content').length,
    jsLate: late('jsgap').length, jsWorst: Math.max(0, ...late('jsgap')),
    uiLate: late('uigap').length, uiWorst: Math.max(0, ...late('uigap')),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const entries = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  for (const name of ['open', 'send']) {
    console.log(`\n${name}`)
    console.table(windows(entries, name).map(summary))
  }
  if (process.argv.includes('--app')) {
    const app = new Set(['route', 'touch', 'lift', 'press', 'jsgap', 'uigap', 'open', 'shown', 'send'])
    for (const [ms, name, a, b, , why] of entries) if (app.has(name)) console.log(String(ms).padStart(8), name.padEnd(6), a ?? '', b ?? '', why ?? '')
  }
  if (process.argv.includes('--all')) for (const w of windows(entries, 'send')) {
    console.log('\nsend')
    for (const [ms, name, a, b, c, why] of w.list) console.log(String(ms - w.at).padStart(6), name.padEnd(8), a ?? '', b ?? '', c ?? '', why ?? '')
  }
}
