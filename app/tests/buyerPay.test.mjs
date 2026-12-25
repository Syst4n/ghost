// KHA-133 step 4: the pay card's data, checked field by field, and the Buyer settings shaping.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approvalFrom, checkoutFrom, checkoutFieldLine } from '../src/lib/approvals.ts'
import { buyerFrom, orderLine } from '../src/lib/buyer.ts'

const checkout = { site: 'shop.test', total: '19.49 EUR', items: ['Wraps · €14.99'], button: 'Place order', card: 'Ghost Bot card',
  shot: 'data:image/jpeg;base64,AAAA', address: '1 Test St', email: 'a@b.test', phone: '+100', identity: 'home address',
  contact: 'work address', choices: ['home address', 'work address'], fieldCheck: { email: 'match' }, limits: '19.49 € of 50 €' }

test('a pay card comes through with its checkout', () => {
  const a = approvalFrom({ id: 'x', profile: 'buyer', action: 'pay', kind: 'buy', checkout })
  assert.equal(a.checkout.total, '19.49 EUR')
  assert.deepEqual(a.checkout.choices, ['home address', 'work address'])
  assert.equal(approvalFrom({ id: 'y', profile: 'chef', action: 'send' }).checkout, null)
})

test('only a jpeg data picture is shown', () => {
  assert.equal(checkoutFrom({ ...checkout, shot: 'https://evil.test/x.png' }).shot, '')
  assert.equal(checkoutFrom({ ...checkout, total: '' }), null)
})

test('the form check line says what differs', () => {
  assert.match(checkoutFieldLine({ fieldCheck: { email: 'match', phone: 'match' } }), /match your pick/)
  assert.match(checkoutFieldLine({ fieldCheck: { email: 'match', postal_code: 'empty' } }), /Not matching your pick: postal code/)
  assert.match(checkoutFieldLine({ fieldCheck: {} }), /check the picture/)
})

test('buyer settings and order lines', () => {
  const d = buyerFrom({ limits: { perPurchase: 30 }, monthSpent: 12.5, orders: [{ id: 'o1', ts: 1797750000, site: 'shop.test',
    total: 349, currency: 'SEK', eur: 30.5, items: ['Hand wraps'], identity: 'work address', contact: 'work address' }] })
  assert.equal(d.limits.perPurchase, 30)
  assert.equal(d.limits.perMonth, 150)
  const line = orderLine(d.orders[0])
  assert.equal(line.title, '349.00 SEK at shop.test')
  assert.match(line.detail, /≈ 30.50 € · work address · Hand wraps/)
  assert.deepEqual(buyerFrom(null).orders, [])
})
