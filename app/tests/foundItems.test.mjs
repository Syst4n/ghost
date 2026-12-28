import assert from 'node:assert/strict'
import { test } from 'node:test'
import { foundItems, needsLookup, splitCards } from '../src/lib/cards.ts'

const brief = (text) => foundItems(text).map((c) => [c.name, c.price, c.store])

test('a found item sent as text gets a photo card', () => {
  assert.deepEqual(brief('**My pick: Trail Jacket | Blue (Large) \u2014 about $13.40 on [Gear Shop](https://gear.test/item/trail-jacket-blue).**\n\nThe lowest listing I found was **US$3.64**.'),
    [['Trail Jacket | Blue (Large)', '$13.40', 'Gear Shop']])
  assert.deepEqual(brief('Three that fit:\n- [Sony WH-1000XM6](https://www.amazon.com/dp/B0) \u2013 AED 1,499, in stock\n- [Bose QC Ultra](https://www.bestbuy.com/p/N1) \u2013 1,299 AED'),
    [['Sony WH-1000XM6', 'AED 1,499', undefined], ['Bose QC Ultra', '1,299 AED', undefined]])
  assert.deepEqual(brief('Hario V60 02 for $24 at [amazon.com](https://www.amazon.com/dp/B1)'), [['Hario V60 02', '$24', 'amazon.com']])
})

test('sources, money news, accounts and answers without a price get none', () => {
  for (const text of [
    'ChatGPT Plus costs $20 a month ([openai.com](https://openai.com/chatgpt/overview)).',
    'It raised $5 million, says [the company](https://x.test/company/round).',
    '**Ordered on Amazon for $32.70.** [Order reference: 420-1](https://www.amazon.com/gp/your-account/order-history)',
    'Your plan is $20, see [Pricing](https://openai.com/pricing).',
    'The clinic opens at 9: [City Clinic](https://clinic.test/opening-hours)',
    'See [Amazon](https://www.amazon.com/) for AED 20 items.',
    '```\n[x](https://x.test/a) AED 20\n```',
  ]) assert.deepEqual(brief(text), [], text)
})

test("the bot's own product card wins, and a photo page alone is looked up", () => {
  const { body, cards } = splitCards('[Slate](https://x.test/item/1) AED 13\n```product\nname: Slate\nphoto: https://steam.test/listing/slate\n```')
  assert.deepEqual(foundItems(body, cards), [])
  assert.equal(needsLookup(cards[0]), true)
})
