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

const { linkBotNames, linkBotTags, splitBotTags } = await import('../src/lib/mentions.ts')

const bots = [
  { profile: 'default', name: 'Atlas' },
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

test('a bot name written plainly gets its logo, in tables and sentences', () => {
  const names = [...bots, { profile: 'cedar', name: 'Cedar' }]
  assert.equal(linkBotNames('| Lumen | Lights |\n| **Sage** | Tutoring |', names), '| [Lumen](botname:lumen) | Lights |\n| **[Sage](botname:sage)** | Tutoring |')
  assert.equal(linkBotNames('Ask Night-owl or Lumen.', names), 'Ask [Night-owl](botname:night-owl) or [Lumen](botname:lumen).')
  assert.equal(linkBotNames('I cedar Cedar is fine', names), 'I cedar [Cedar](botname:cedar) is fine')
})

test('plain bot names leave words, the app, tags, code and links alone', () => {
  const names = [...bots, { profile: 'cedar', name: 'Cedar' }]
  assert.equal(linkBotNames('Cedar this helps. - Cedar you like it', names), 'Cedar this helps. - Cedar you like it')
  assert.equal(linkBotNames('Ghost Bot is the app; ghost and lumen are words', names), 'Ghost Bot is the app; ghost and lumen are words')
  assert.equal(linkBotNames('`Lumen` [Lumen](https://lumen.com) C:\\Lumen\\x Lumen-like Lumens', names), '`Lumen` [Lumen](https://lumen.com) C:\\Lumen\\x Lumen-like Lumens')
  assert.equal(linkBotNames(linkBotTags('@Lumen', names), names), '[@Lumen](bot:lumen)')
})

test('Ghost Hub is the program, not the bot Ghost', () => {
  const bots = [{ name: 'Ghost', profile: 'ghost' }]
  assert.equal(linkBotNames('**Ghost Hub restarted.**', bots), '**Ghost Hub restarted.**')
  assert.match(linkBotNames('I asked Ghost to look.', bots), /botname:ghost/)
})
