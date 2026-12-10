import assert from 'node:assert/strict'
import { test } from 'node:test'

const { updateStep, phoneStep, ago } = await import('../src/lib/codeUpdates.ts')

const idle = { state: 'idle' }
const base = { ok: true, available: false, version: '0.3.5', platform: 'win32', status: idle }

test('a new version shows its number and the Download button', () => {
  const step = updateStep({ ...base, available: true, targetVersion: '0.3.6', changes: ['a', 'b'] })
  assert.equal(step.line, 'Version 0.3.6 is available · 2 changes.')
  assert.equal(step.stage, 1)
  assert.equal(step.action, 'download')
  assert.equal(step.label, 'Download')
})

test('a downloaded version installs; the desktop app rebuilds itself', () => {
  const view = { ...base, available: true, targetVersion: '0.3.6', downloaded: { target: 'abc', version: '0.3.6', at: 1 }, window: { stale: false, ready: false, exe: true } }
  assert.equal(updateStep(view).label, 'Install')
  const desk = updateStep(view, { desktop: true })
  assert.equal(desk.label, 'Install and rebuild')
  assert.equal(desk.stage, 2)
  assert.equal(desk.action, 'apply')
  assert.match(desk.line, /0\.3\.6 is downloaded and ready to install on the PC/)
  assert.match(updateStep({ ...view, platform: 'darwin' }).line, /on the Mac/)
})

test('while the hub works the step is busy and names what runs', () => {
  const step = updateStep({ ...base, status: { state: 'updating', message: 'Building the Windows app' } })
  assert.deepEqual([step.busy, step.stage, step.line], [true, 2, 'Building the Windows app'])
  assert.equal(updateStep({ ...base, status: { state: 'downloading' } }).stage, 1)
  assert.equal(updateStep({ ...base, status: { state: 'restarting' } }).stage, 3)
  assert.equal(updateStep(base, { waiting: true }).busy, true)
})

test('a blocked download or a failed install stays on screen with a way to try again', () => {
  const blocked = updateStep({ ...base, available: true, status: { state: 'blocked', message: 'Your edit to app.py clashes' } })
  assert.deepEqual([blocked.problem, blocked.action, blocked.label], [true, 'download', 'Download again'])
  const failed = updateStep({ ...base, available: true, downloaded: { target: 'abc', at: 1 }, status: { state: 'failed', message: 'pnpm build failed' } })
  assert.deepEqual([failed.problem, failed.stage, failed.action, failed.label, failed.line], [true, 2, 'apply', 'Try again', 'pnpm build failed'])
  const nothing = updateStep({ ...base, status: { state: 'failed' } })
  assert.equal(nothing.action, 'check')
})

test('after the install: restart the app, rebuild a stale window, restart the hub, or reload the page', () => {
  const ready = updateStep({ ...base, window: { stale: true, ready: true, exe: true, built: { commit: 'abc', version: '0.3.6', at: 1 } } }, { desktop: true })
  assert.deepEqual([ready.restart, ready.stage, ready.label], [true, 3, 'Restart Ghost Bot'])
  const stale = updateStep({ ...base, window: { stale: true, ready: false, exe: true, version: '0.3.4' } }, { desktop: true })
  assert.equal(stale.action, 'rebuild')
  assert.match(stale.line, /0\.3\.4 → 0\.3\.5/)
  // The web page and the iPhone don't rebuild the desktop app.
  assert.equal(updateStep({ ...base, window: { stale: true, ready: true, exe: true } }).restart, undefined)
  assert.equal(updateStep({ ...base, restartNeeded: true }).action, 'restart-hub')
  const reload = updateStep({ ...base, last: { at: 200, version: '0.3.6' } }, { opened: 100 })
  assert.deepEqual([reload.reload, reload.line], [true, 'Updated to 0.3.6. Reload this page to use it.'])
  assert.equal(updateStep({ ...base, last: { at: 50 } }, { opened: 100 }).quiet, true)
})

test('nothing waiting is a quiet Check now', () => {
  const step = updateStep({ ...base, checkedAt: Date.now() / 1000 - 120 })
  assert.deepEqual([step.quiet, step.action, step.line], [true, 'check', 'Up to date · checked 2 min ago'])
  assert.equal(updateStep(null).line, 'Checking…')
  assert.equal(updateStep(null, { error: 'Not connected' }).line, 'Not connected')
})

test('ago reads seconds as minutes, hours and days', () => {
  const now = 1_000_000_000_000
  assert.equal(ago(now / 1000 - 20, now), 'just now')
  assert.equal(ago(now / 1000 - 600, now), '10 min ago')
  assert.equal(ago(now / 1000 - 7200, now), '2 h ago')
  assert.equal(ago(now / 1000 - 3 * 86400, now), '3 d ago')
})

const row = (id, version) => ({ id, commit: id.slice(0, 7), version })

test('the iPhone row: version ready, sent, and on the newest', () => {
  const ready = phoneStep({ upToDate: true, version: '0.3.6', latest: row('u2', '0.3.6'), released: row('u1', '0.3.5'), status: idle,
    phone: { at: 1, id: 'u1', version: '0.3.5', known: true } })
  assert.equal(ready.line, 'Version 0.3.6 is ready for your iPhone.')
  assert.deepEqual([ready.canSend, ready.label, ready.runs], [true, 'Send to iPhone', '0.3.5'])
  const sent = phoneStep({ upToDate: true, version: '0.3.6', latest: row('u2', '0.3.6'), released: row('u2', '0.3.6'), status: idle,
    sent: { at: Date.now() / 1000, by: 'pc' }, phone: { at: 1, id: 'u1', version: '0.3.5', known: true } })
  assert.match(sent.line, /^Sent version 0\.3\.6 just now\. Open Ghost Bot on the iPhone and tap Update\.$/)
  assert.deepEqual([sent.sent, sent.label], [true, 'Send again'])
  const newest = phoneStep({ upToDate: true, latest: row('u2', '0.3.6'), released: row('u2', '0.3.6'), status: idle,
    phone: { at: 1, id: 'u2', version: '0.3.6', known: true } })
  assert.deepEqual([newest.line, newest.canSend], ['Your iPhone has the newest version.', false])
})

test('the iPhone row: not built yet, building, failed', () => {
  const stale = phoneStep({ upToDate: false, version: '0.3.6', latest: row('u1', '0.3.5'), released: row('u1', '0.3.5'), status: idle, phone: null })
  assert.equal(stale.line, 'Version 0.3.6 isn’t built for the iPhone yet.')
  assert.deepEqual([stale.canSend, stale.seen], [true, false])
  const building = phoneStep({ upToDate: false, latest: null, released: null, status: { state: 'publishing', message: 'Building the iPhone update (2 min)' } })
  assert.deepEqual([building.busy, building.canSend, building.line], [true, false, 'Building the iPhone update (2 min)'])
  const failed = phoneStep({ upToDate: false, latest: null, released: null, status: { state: 'failed', message: 'expo export failed' } })
  assert.deepEqual([failed.problem, failed.failure, failed.label], [true, 'expo export failed', 'Try again'])
  assert.equal(phoneStep(null).line, 'Checking…')
})

test('a failed Restart Ghost Bot says why and keeps the same button', () => {
  const view = { ...base, window: { stale: true, ready: true, exe: true, built: { commit: 'abc', version: '0.3.8', at: 1 } } }
  const step = updateStep(view, { desktop: true, error: 'Close Ghost Bot and open it again from the Start menu.' })
  assert.deepEqual([step.restart, step.label, step.problem], [true, 'Restart Ghost Bot', true])
  assert.match(step.line, /Start menu/)
  const busy = updateStep({ ...view, status: { state: 'updating', message: 'Building' } }, { desktop: true, error: 'old' })
  assert.equal(busy.line, 'Building')
})
