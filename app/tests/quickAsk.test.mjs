import { addFiles, fileName, fileTarget, joinSpoken, shortcutFromKeys, MAX_BOX_FILES, pickBot, shortcutLabel } from '../src/lib/quickAsk.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const bots = [{ profile: 'ghost', name: 'Ghost' }, { profile: 'tempo', name: 'Tempo' }]

test('the Ask box keeps the bot already picked', () => {
  assert.equal(pickBot(bots, 'tempo', 'ghost'), 'tempo')
})

test('the Ask box offers the bot asked last, then the first', () => {
  assert.equal(pickBot(bots, '', 'tempo'), 'tempo')
  assert.equal(pickBot(bots, 'gone', 'also-gone'), 'ghost')
  assert.equal(pickBot([], '', 'tempo'), '')
})

test('files go to the open chat, else the first visible bot', () => {
  const roster = [{ profile: 'secret', hidden: true }, { profile: 'ghost' }, { profile: 'tempo' }]
  assert.equal(fileTarget('tempo', roster), 'tempo')
  assert.equal(fileTarget('', roster), 'ghost')
  assert.equal(fileTarget('deleted', roster), 'ghost')
  assert.equal(fileTarget('', []), '')
})

test('shortcuts read in Mac words', () => {
  assert.equal(shortcutLabel('Alt+Space'), '⌥ Option + Space')
  assert.equal(shortcutLabel('Super+Shift+g'), '⌘ Command + ⇧ Shift + G')
})

test('files dropped on the Ask box are listed once and capped', () => {
  assert.deepEqual(addFiles(['/a.png'], ['/a.png', '/b.pdf', '']), ['/a.png', '/b.pdf'])
  const many = Array.from({ length: 20 }, (_, i) => `/f${i}.txt`)
  assert.equal(addFiles([], many).length, MAX_BOX_FILES)
})

test('file names drop the folder and the paste time stamp', () => {
  assert.equal(fileName('/Users/me/Desktop/report.pdf'), 'report.pdf')
  assert.equal(fileName('/cache/pasted/1796644989123-Screenshot.png'), 'Screenshot.png')
})

test('spoken words join what is already typed', () => {
  assert.equal(joinSpoken('', '  hello there '), 'hello there')
  assert.equal(joinSpoken('Summarise this  ', 'in two lines'), 'Summarise this in two lines')
})

test('pressed keys become a shortcut', () => {
  const none = { altKey: false, metaKey: false, ctrlKey: false, shiftKey: false }
  assert.equal(shortcutFromKeys({ ...none, code: 'Space', altKey: true }), 'Alt+Space')
  assert.equal(shortcutFromKeys({ ...none, code: 'KeyG', metaKey: true, shiftKey: true }), 'Shift+Super+G')
  assert.equal(shortcutFromKeys({ ...none, code: 'Digit1', ctrlKey: true }), 'Control+1')
  assert.equal(shortcutFromKeys({ ...none, code: 'AltLeft', altKey: true }), '')
})
