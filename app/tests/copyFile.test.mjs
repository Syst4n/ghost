/** Copy on a file takes the file itself, on the computer that has it (Owner, 31 Dec 2026). */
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
globalThis.location ??= { href: 'http://127.0.0.1:7430/', origin: 'http://127.0.0.1:7430' }
const { copyFile, onThisComputer } = await import('../src/lib/copyFile.ts')
const { hub } = await import('../src/lib/hub.ts')

test('only the hub’s own files, and only on the computer it runs on', () => {
  const local = 'http://127.0.0.1:7430/api/upload/6872e86183c2ed56?token=t'
  assert.equal(onThisComputer(local), local)
  assert.equal(onThisComputer('/api/file?path=a.pdf', 'http://localhost:7430/'), 'http://localhost:7430/api/file?path=a.pdf')
  assert.equal(onThisComputer('/api/file?path=a.pdf', 'https://pc.example.ts.net:8443/'), null)
  assert.equal(onThisComputer('https://pc.example.ts.net:8443/api/upload/6872e86183c2ed56'), null)
  assert.equal(onThisComputer('http://127.0.0.1:7430/api/cards/image?url=x'), null)
  assert.equal(onThisComputer('https://shop.example/a.jpg'), null)
})

test('the hub copies it; elsewhere it says what to do instead', async () => {
  const asked = []
  hub.rest = async (path, body) => { asked.push([path, body]); return { ok: true } }
  const url = 'http://127.0.0.1:7430/api/upload/6872e86183c2ed56?token=t'
  assert.equal(await copyFile({ name: 'Untitled document.docx', url }), 'File copied')
  assert.deepEqual(asked, [['/api/file/copy', { url }]])
  await assert.rejects(copyFile({ name: 'a.pdf', url: 'https://pc.example.ts.net:8443/api/upload/6872e86183c2ed56' }), /Use Download/)
})
