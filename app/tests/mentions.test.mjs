import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

// Use the same extensionless TypeScript imports as the app.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.startsWith('.') || /\.[a-z]+$/i.test(specifier)) throw error
      return next(specifier + '.ts', context)
    }
  },
})

const { applyEvent, foldRelays, groupSteps, itemsFromHistory, mergeInterim, previewDetailsOf, reconcile } = await import('../src/lib/chat.ts')

const { linkBotTags, splitBotTags } = await import('../src/lib/mentions.ts')

const bots = [
  { profile: 'default', name: 'Guide' },
  { profile: 'ghost', name: 'Ghost' },
  { profile: 'sage', name: 'Sage' },
  { profile: 'night-owl', name: 'Night-owl' },
  { profile: 'lumen', name: 'Lumen' },
]

test('the plain word Ghost is never a tag, the app is Ghost Bot', () => {
  const text = 'Ghost Bot is the main app; Ghost is a bot. I can see the Ghost Bot logo and "Ghost Bot" in white.'
  assert.equal(linkBotTags(text, bots), text)
  assert.deepEqual(splitBotTags(text, bots), [text])
})

test('an explicit @name is a tag, exact and in any capitals', () => {
  assert.equal(linkBotTags('Ask @Ghost to check', bots), 'Ask [@Ghost](bot:ghost) to check')
  assert.equal(linkBotTags('@sage, are you there?', bots), '[@sage](bot:sage), are you there?')
  assert.equal(linkBotTags('Hi (@Lumen) and @SAGE.', bots), 'Hi ([@Lumen](bot:lumen)) and [@SAGE](bot:sage).')
  assert.equal(linkBotTags("Thanks @Ghost's way", bots), "Thanks [@Ghost](bot:ghost)'s way")
  assert.equal(linkBotTags('@Night-owl please', bots), '[@Night-owl](bot:night-owl) please')
  assert.equal(linkBotTags('@hermes hello', bots), '[@hermes](bot:default) hello')
})

test('a name that only starts like a bot is not a tag', () => {
  for (const t of ['@Ghostly thing', '@Ghost-Bot', 'mail me at a@ghost.com', 'see @ghost.com', '@Sages', 'x@Ghost', 'path C:\\a\\@Ghost']) {
    assert.equal(linkBotTags(t, bots), t, t)
  }
})

test('tags stay out of code, links and urls', () => {
  const t = 'Run `@Ghost` and [@Ghost](https://x.y) or https://a.b/@Ghost\n```\n@Ghost\n```'
  assert.equal(linkBotTags(t, bots), t)
})

test('your own message: tags split out of plain text', () => {
  assert.deepEqual(splitBotTags('@Sage', bots), [{ profile: 'sage', label: '@Sage' }])
  assert.deepEqual(splitBotTags('Ghost bot is the app, @Ghost is different', bots), ['Ghost bot is the app, ', { profile: 'ghost', label: '@Ghost' }, ' is different'])
  assert.deepEqual(splitBotTags('', bots), [])
})
