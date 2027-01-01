// The Windows app froze ("Not Responding", 5 s at a time) because WebView2 turns every CSS app-region: drag area into
// native windows laid over the page: about 60 of them, reordered up to 2,000 times a second when the layout moved
// (measured in the real app, 31 Dec 2026). The window is moved from JavaScript instead (WindowControls.tsx).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { windowDragAt } from '../src/lib/windowDrag.ts'

const src = new URL('../src/', import.meta.url)

test('no style or component makes a native drag region', () => {
  for (const name of readdirSync(src, { recursive: true })) {
    if (!/\.(css|tsx?)$/.test(name)) continue
    const text = readFileSync(new URL(name.replaceAll('\\', '/'), src), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    assert.doesNotMatch(text, /app-region\s*:|AppRegion\s*:/, `${name} brings the native drag windows back`)
  }
})

/** An element that answers closest() for the selectors it (or a parent) matches. */
const el = (...matches) => ({ closest: (selector) => (matches.some((m) => selector.split(',').some((s) => s.trim() === m)) ? {} : null) })

test('a press moves the window from the same places as before', () => {
  assert.equal(windowDragAt(el('.drag'), 500), true) // the empty part of the page column, far below the top strip
  assert.equal(windowDragAt(el(), 20), true) // the top strip of a page without a header
  assert.equal(windowDragAt(el(), 500), false) // the page itself
  assert.equal(windowDragAt(el('.drag', 'button'), 500), false) // a page button in the column
  assert.equal(windowDragAt(el('.drag', '.no-drag'), 20), false)
  assert.equal(windowDragAt(el('.transcript'), 20), false)
  assert.equal(windowDragAt(null, 20), false)
})
