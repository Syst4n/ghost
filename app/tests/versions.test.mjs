import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Settings > About on the PC, the iPhone and the hub all show one version (Owner, 7 Dec 2026).
const root = new URL('../../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

test('every app and the hub carry the version at the top of the version history', () => {
  const history = read('app/src/lib/releases.ts')
  const current = history.match(/APP_VERSION = '([^']+)'/)[1]
  assert.equal(history.match(/version: '([^']+)'/)[1], current, 'newest release row')
  assert.equal(JSON.parse(read('app/package.json')).version, current, 'PC/web app (About)')
  assert.equal(JSON.parse(read('app/src-tauri/tauri.conf.json')).version, current, 'Windows/Mac app')
  assert.equal(read('app/src-tauri/Cargo.toml').match(/^version = "([^"]+)"/m)[1], current, 'Cargo.toml')
  assert.equal(JSON.parse(read('mobile/app.json')).expo.version, current, 'iPhone app (Settings)')
  assert.equal(JSON.parse(read('mobile/package.json')).version, current, 'iPhone package')
  assert.equal(read('hub/groove_hub/__init__.py').match(/HUB_VERSION = "([^"]+)"/)[1], current, 'hub')
})
