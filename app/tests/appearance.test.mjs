import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { appearanceKey, preferenceOf, resolveAppearance } from '../src/lib/appearance.ts'
import { registerHooks } from 'node:module'
registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === './appearance' ? './appearance.ts' : specifier, context)
  },
})
const { connectAppearance } = await import('../src/lib/browserAppearance.ts')

function browser(saved, system) {
  const storage = new Map(saved ? [[appearanceKey, saved]] : [])
  const localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) }
  const changes = new EventTarget()
  const media = Object.assign(new EventTarget(), { matches: system === 'light' })
  const document = { documentElement: { dataset: {} }, querySelector: () => ({ content: '' }) }
  const window = Object.assign(changes, { localStorage, document, matchMedia: () => media })
  const boot = () => runInNewContext(readFileSync(new URL('../public/appearance-boot.js', import.meta.url), 'utf8'), { window, document })
  const mode = () => document.documentElement.dataset.theme
  return { boot, mode, window, system(light) { media.matches = light; media.dispatchEvent(new Event('change')) } }
}

test('first launch, damaged storage and unavailable system use the legacy dark appearance', () => {
  for (const invalid of [undefined, null, 'LIGHT', '']) assert.equal(preferenceOf(invalid), 'dark')
  assert.equal(resolveAppearance('system', null), 'dark')
})

test('the first paint agrees with the shared resolver for each stored choice', () => {
  for (const saved of [null, 'broken', 'system', 'light', 'dark']) {
    for (const system of ['light', 'dark']) {
      const b = browser(saved, system)
      b.boot()
      assert.equal(b.mode(), resolveAppearance(preferenceOf(saved), system))
    }
  }
})

test('System changes live, explicit choices override it and survive relaunch', () => {
  const b = browser('system', 'dark')
  const a = connectAppearance(b.window)
  b.system(true)
  assert.equal(b.mode(), 'light')
  a.set('dark')
  b.system(false)
  b.system(true)
  assert.equal(b.mode(), 'dark')
  b.boot()
  assert.equal(b.mode(), 'dark')
  a.dispose()
  const reopened = connectAppearance(b.window)
  assert.equal(reopened.get(), 'dark')
  reopened.set('light')
  b.system(false)
  assert.equal(b.mode(), 'light')
  reopened.set('system')
  assert.equal(b.mode(), 'dark')
  b.system(true)
  assert.equal(b.mode(), 'light')
})

test('native preference hydration and rapid writes keep the last selection on relaunch', async () => {
  const { storedPreference } = await import('../src/lib/appearance.ts')
  let saved = 'light'
  const writes = []
  const local = storedPreference(async () => saved, async value => { writes.push(value); saved = value })
  assert.equal(await local.load(), 'light')
  await Promise.all([local.save('dark'), local.save('system')])
  assert.deepEqual(writes, ['dark', 'system'])
  assert.equal(await local.load(), 'system')
  const blocked = storedPreference(async () => { throw Error() }, async () => { throw Error() })
  assert.equal(await blocked.load(), 'dark')
  await blocked.save('light')
})
