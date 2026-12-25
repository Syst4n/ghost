import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The fix lives in patches/react-native+0.88.1.patch. A React Native update would drop it without a word.
const root = new URL('..', import.meta.url)
const version = JSON.parse(readFileSync(new URL('package.json', root))).dependencies['react-native']
const patch = readFileSync(new URL(`patches/react-native+${version}.patch`, root), 'utf8')
const body = patch.match(/\+function isPastEdge\(e: ScrollEvent\): boolean \{\n([\s\S]*?)\n\+\}/)[1].replace(/^\+/gm, '')
const isPastEdge = new Function('e', body)
const at = (y, extra = {}) => isPastEdge({ nativeEvent: { contentOffset: { x: 0, y }, contentSize: { height: 2000 }, layoutMeasurement: { height: 800 }, ...extra } })

test('a list pulled past its top or bottom is springing back, so taps go to its rows', () => {
  assert.equal(at(-60), true)
  assert.equal(at(1260), true)
})

test('a list that glides on after a flick still stops under the finger', () => {
  assert.equal(at(400), false)
  assert.equal(at(0), false)
})

test('a short list and one with room at the top have their own edges', () => {
  assert.equal(at(-40, { contentSize: { height: 300 } }), true)
  assert.equal(at(-50, { contentInset: { top: 50, bottom: 0 } }), false)
})
