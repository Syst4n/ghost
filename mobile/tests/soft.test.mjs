import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// A swipe that ends starts its animation on the screen's own thread. A plain function called there closes the app (the model menu, 1 Jan 2027).
test('the motion helpers may run on the screen thread', () => {
  const code = readFileSync(new URL('../src/lib/soft.ts', import.meta.url), 'utf8')
  for (const name of ['softTiming', 'softSpring', 'pageSpring'])
    assert.match(code, new RegExp(`export function ${name}\\([^)]*\\) \\{\\s*'worklet'`), name)
})
