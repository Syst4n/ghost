import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    // usage.ts only needs computerWord() from the hub client, which needs a browser; give it a stand-in.
    if (specifier === './hub' && context.parentURL?.endsWith('/lib/usage.ts')) {
      return { url: 'data:text/javascript,export const computerWord = () => "PC"', shortCircuit: true }
    }
    try {
      return next(specifier, context)
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.startsWith('.') || /\.[a-z]+$/i.test(specifier)) throw error
      return next(specifier + '.ts', context)
    }
  },
})

const { meterSpend, usageMeter } = await import('../src/lib/usage.ts')

const plan = (spend) => ({
  available: true, provider: 'openai-codex', plan: 'Plus',
  windows: [{ label: 'Session', usedPercent: 38, resetAt: null, detail: null, scope: 's' }, { label: 'Weekly', usedPercent: 81, resetAt: null, detail: null, scope: 'w' }],
  spend,
})

test('the meter shows the plan and this week\'s API dollars', () => {
  const m = usageMeter(plan({ days: 7, cost: 4.372, estimated: false, top: [{ name: 'Kimi K3', cost: 2.6 }, { name: 'Free', cost: 0 }] }))
  assert.equal(m.percent, 81)
  assert.equal(m.tone, 'high')
  assert.equal(m.spend.display, '$4.37')
  assert.deepEqual(m.spend.top, [{ name: 'Kimi K3', display: '$2.60' }])
  assert.match(m.label, /Weekly 81% used.*API spend this week: \$4\.37/)
})

test('an old hub without spend keeps the plan meter as it was', () => {
  const m = usageMeter(plan(undefined))
  assert.equal(m.spend, null)
  assert.equal(m.percent, 81)
})

test('spend alone still shows when the plan numbers are unknown', () => {
  const m = usageMeter({ available: false, reason: 'signed out', spend: { days: 7, cost: 12.4, estimated: true } })
  assert.equal(m.percent, null)
  assert.equal(m.windows.length, 0)
  assert.equal(m.spend.display, '~$12')
})

test('nothing known shows nothing', () => {
  assert.equal(usageMeter({ available: false }), null)
  assert.equal(usageMeter(undefined), null)
})

test('a week without paid usage says $0, tiny amounts say <$0.01', () => {
  assert.equal(meterSpend({ days: 7, cost: 0, estimated: false }).display, '$0')
  assert.equal(meterSpend({ days: 7, cost: 0.004, estimated: false }).display, '<$0.01')
  assert.equal(meterSpend({ days: 7, cost: 150.2, estimated: false }).display, '$150')
  assert.equal(meterSpend(null), null)
})
