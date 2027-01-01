/** A file he sent keeps its name, type and size, and its message shows once (Owner, 31 Dec 2026). */
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context) } catch (error) {
      if (specifier.startsWith('.') && !specifier.endsWith('.ts')) return nextResolve(`${specifier}.ts`, context)
      throw error
    }
  },
})
const { itemsFromHistory, reconcile } = await import('../src/lib/chat.ts')
const { rememberUploadTypes, uploadSize } = await import('../src/lib/uploadTypes.ts')

const ID = '6872e86183c2ed56'
const stored = (ref, text = 'Make it shorter.\n\nKeep the facts.') => ({ role: 'user', timestamp: 100, content:
  `${text}\n\n@file:${ref}\n\n[Groove now: Thursday 31 December 2026, 16:36.]\n\n--- Attached Context ---\n\n\u{1F4CE} @file:${ref} (application/pdf)` })
const one = (row) => itemsFromHistory([row])[0]

test('a name with spaces stays whole, however Hermes quotes it', () => {
  for (const [q, name] of [['`', 'Untitled document.docx'], ['"', 'Q3 `draft` plan.xlsx'], ["'", 'a "b" `c`.pdf'], ['', 'plain.zip']]) {
    const item = one(stored(`${q}AppData/Local/GrooveBot/uploads/ghost/${ID}-${name}${q}`))
    assert.deepEqual([item.attachments.map((f) => f.name), item.text], [[name], 'Make it shorter.\n\nKeep the facts.'])
  }
  const two = one({ role: 'user', content: `Both\n\n@file:\`u/${ID}-a b.docx\` @file:u/1111111111111111-c.pdf` })
  assert.deepEqual([two.text, two.attachments.map((f) => f.name)], ['Both', ['a b.docx', 'c.pdf']])
})

test('text that only looks like a reference is left alone', () => {
  assert.equal(one({ role: 'user', content: 'see @file:`notes one.md` please' }).text, 'see @file:`notes one.md` please')
})

test('the message on screen and the stored one are the same message, and keep the size', () => {
  const now = Date.now() / 1000
  const file = { id: ID, name: 'Untitled document.docx', mime: 'application/x-real', size: 11264, url: `/api/upload/${ID}` }
  const sent = [{ id: 'live', kind: 'user', text: 'Make it shorter.\n\nKeep the facts.', ts: now, attachments: [file] }]
  const after = reconcile(sent, itemsFromHistory([{ ...stored(`\`x/${ID}-Untitled document.docx\``), timestamp: now + 3 }]))
  assert.deepEqual(after.filter((i) => i.kind === 'user').map((i) => [i.id, i.attachments[0].size]), [['live', 11264]])
})

test('after a restart the size comes from the Library', () => {
  rememberUploadTypes([{ id: ID, mime: 'application/pdf', size: 11264 }])
  assert.equal(uploadSize(`http://127.0.0.1/api/upload/${ID}?token=x`), 11264)
})
