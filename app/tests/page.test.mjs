import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

// Import pure regex logic cleanly by reading page.ts (matches app/tests/routines.test.mjs style if ts isn't directly loaded)
const dir = dirname(fileURLToPath(import.meta.url))
const src = readFileSync(join(dir, '../src/lib/page.ts'), 'utf8')
const fnMatch = src.match(/export const pageAppTitle = \(source: string\) => \{[\s\S]*?\n\}/)
assert.ok(fnMatch, 'pageAppTitle found in page.ts')
const pageAppTitle = new Function('source', fnMatch[0].replace(/^export const pageAppTitle = \(source: string\) => \{/, '').replace(/\}$/, ''))

test('reads literal Page title', () => {
  assert.equal(pageAppTitle('<Page title="Lord Huron - Drops in the Lake"><Lyrics /></Page>'), 'Lord Huron - Drops in the Lake')
  assert.equal(pageAppTitle('<Page title="Буйно Голова — Гио Пика (English translation)"><Lyrics /></Page>'), 'Буйно Голова — Гио Пика (English translation)')
})

test('falls back to Artist - Song for legacy SONG expression pages', () => {
  const legacy = `const SONG = {\n  "song": "Drops in the Lake",\n  "artist": "Lord Huron"\n};\nexport default function App() { return <Page title={SONG.song}><Lyrics {...SONG} /></Page>; }`
  assert.equal(pageAppTitle(legacy), 'Lord Huron - Drops in the Lake')
})

test('falls back to h1 when no Page title exists', () => {
  assert.equal(pageAppTitle('<div><h1>Weekly Plan</h1></div>'), 'Weekly Plan')
})

test('only the page\'s own title counts, never a tooltip or a row further down', () => {
  const money = 'const a = <button onClick={() => go(1)} title={`${i.full || i.label}: ${CUR} ${fmt(i.v)}`} />\nconst b = <Line title="Groceries" />\nexport default () => <div><h1>Money</h1></div>'
  assert.equal(pageAppTitle(money), 'Money')
  assert.equal(pageAppTitle('const b = <Line title="Groceries" />'), undefined)
  assert.equal(pageAppTitle('const rows = [{ title: "Rent" }]\n<Page width="wide" title="Owner\'s budget" summary="x">'), "Owner's budget")
  assert.equal(pageAppTitle('<Page title={`Budget ${month}`}><h1>Budget</h1></Page>'), 'Budget')
  assert.equal(pageAppTitle('const DATA = { "title": "Week plan" }\n<Page title={DATA.title}>'), 'Week plan')
})
