/** Sums up a speed log: node scripts/perf-summary.mjs perf-log.json */
import { readFileSync } from 'node:fs'

const { version, entries } = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const groups = Map.groupBy(entries, (e) => (e.kind === 'tap' ? `tap ${e.from} > ${e.screen}` : `freeze on ${e.screen}`))
console.log(`Version ${version}, ${entries.length} entries`)
for (const [name, list] of [...groups].sort()) {
  const ms = list.map((e) => e.ms).sort((a, b) => a - b)
  const total = name.startsWith('freeze') ? `, together ${ms.reduce((a, b) => a + b, 0)} ms` : ''
  console.log(`${name}: ${ms.length} times, middle ${ms[Math.floor(ms.length / 2)]} ms, longest ${ms.at(-1)} ms${total}`)
}
