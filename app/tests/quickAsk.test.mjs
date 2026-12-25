import { answerSoFar, botByNumber, isWorking, leadingMention, matchBots, mentionQuery, withCopied, withSelection, addFiles, fileName, fileTarget, joinSpoken, MAX_BOX_FILES, pickBot, shortcutLabel, withMention } from '../src/lib/quickAsk.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const bots = [{ profile: 'ghost', name: 'Ghost' }, { profile: 'pace', name: 'Pace' }]

test('the Ask box keeps the bot already picked', () => {
  assert.equal(pickBot(bots, 'pace', 'ghost'), 'pace')
})

test('the Ask box offers the bot asked last, then the first', () => {
  assert.equal(pickBot(bots, '', 'pace'), 'pace')
  assert.equal(pickBot(bots, 'gone', 'also-gone'), 'ghost')
  assert.equal(pickBot([], '', 'pace'), '')
})

test('files go to the open chat, else the first visible bot', () => {
  const roster = [{ profile: 'secret', hidden: true }, { profile: 'ghost' }, { profile: 'pace' }]
  assert.equal(fileTarget('pace', roster), 'pace')
  assert.equal(fileTarget('', roster), 'ghost')
  assert.equal(fileTarget('deleted', roster), 'ghost')
  assert.equal(fileTarget('', []), '')
})

test('shortcuts read in Mac words', () => {
  assert.equal(shortcutLabel('Alt+Space'), '⌥ Option + Space')
  assert.equal(shortcutLabel('Super+Shift+g'), '⌘ Command + ⇧ Shift + G')
})

test('shortcuts read in Windows words on Windows', () => {
  assert.equal(shortcutLabel('Alt+Space', true), 'Alt + Space')
  assert.equal(shortcutLabel('Control+Shift+g', true), 'Ctrl + Shift + G')
  assert.equal(shortcutLabel('Super+k', true), 'Win + K')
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

const team = [{ profile: 'ghost', name: 'Assistant' }, { profile: 'charles', name: 'Charles Oliveira' }, { profile: 'connor', name: 'Connor McGregor' }]

test('typing @ and a name lists the bots it fits', () => {
  assert.equal(mentionQuery('@co'), 'co')
  assert.equal(mentionQuery('@'), '')
  assert.equal(mentionQuery('@co hi'), null)
  assert.equal(mentionQuery('hi @co'), null)
  assert.deepEqual(matchBots(team, 'c').map((b) => b.profile), ['charles', 'connor'])
  assert.deepEqual(matchBots(team, 'mcg').map((b) => b.profile), ['connor'])
  assert.deepEqual(matchBots(team, 'oliv').map((b) => b.profile), ['charles'])
})

test('@name before a question picks that bot', () => {
  assert.deepEqual(leadingMention('@connor what time is it', team), { profile: 'connor', rest: 'what time is it' })
  assert.deepEqual(leadingMention('@char hi', team), { profile: 'charles', rest: 'hi' })
  assert.equal(leadingMention('@c hi', team), null)
  assert.equal(leadingMention('no mention', team), null)
})

test('the number keys pick bots in list order', () => {
  assert.equal(botByNumber(team, '2'), 'charles')
  assert.equal(botByNumber(team, '9'), null)
  assert.equal(botByNumber(team, 'a'), null)
})

test('copied text goes after the question', () => {
  assert.equal(withCopied('Explain this:  ', 'some code'), 'Explain this:\n\nsome code')
  assert.equal(withCopied('', 'some code'), 'some code')
})

test('the box shows only the new answer of its own turn', () => {
  const items = [
    { id: 'old', kind: 'assistant', text: 'earlier answer', ts: 10 },
    { id: 'u1', kind: 'user', text: 'question', ts: 100 },
    { id: 'a0', kind: 'assistant', text: 'working on it', ts: 101, interim: true },
    { id: 'a1', kind: 'assistant', text: 'Here you go', ts: 102 },
    { id: 'a2', kind: 'assistant', text: 'And more' },
  ]
  assert.deepEqual(answerSoFar(items, new Set(['old']), 99), { text: 'Here you go\n\nAnd more', needsChat: false })
  assert.equal(answerSoFar([...items, { id: 'p', kind: 'approval', ts: 103 }], new Set(), 99).needsChat, true)
  assert.equal(answerSoFar(items, new Set(), 1000).text, 'And more')
})

test('selected text goes under the question as a quote', () => {
  assert.equal(withSelection('What does this mean?', 'line one\nline two'), 'What does this mean?\n\n> line one\n> line two')
  assert.equal(withSelection('  ', '  just this  '), '> just this')
  assert.equal(withSelection('No selection', null), 'No selection')
  assert.equal(withSelection('Blank', '  \n '), 'Blank')
})


test('a bot counts as working only while a turn runs', () => {
  for (const status of ['sending', 'thinking', 'streaming', 'stopping']) assert.equal(isWorking(status), true)
  for (const status of ['idle', 'opening', undefined]) assert.equal(isWorking(status), false)
})

test('KHA-129: picking a bot puts its first name in front, replacing one already there', () => {
  assert.equal(withMention('book a table', 'Chef Remy'), '@Chef book a table')
  assert.equal(withMention('@Con book a table', 'Chef Remy'), '@Chef book a table')
  assert.equal(withMention('', 'Pace'), '@Pace ')
})
