#!/usr/bin/env node
/**
 * A stand-in hub with made-up data, for measuring the iPhone app in the simulator (KHA-159). Never the real hub: it
 * reads and writes nothing of the owner's. The bots and answers are the demo's (app/src/lib/demo.ts); on top of them
 * come many threads, because a handful hid what made the app slow with 153.
 *
 *   node mobile/scripts/test-hub.mjs [port] [threads] [open]     default 7499 153 88
 *   then pair the simulator with http://localhost:7499/#pair=test
 *
 * POST /test/slow {ms, fail}: every list then answers that late, or with an error, like a busy computer.
 * The web app is served too, when app/dist is built.
 * GET /test/log: every opened chat and request, to see which taps arrived. POST /test/log clears it.
 */
import { createServer } from 'node:http'
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

// The shared files import each other without an extension, as bundlers allow.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL) {
      const file = new URL(`${specifier}.ts`, context.parentURL)
      if (existsSync(fileURLToPath(file))) return next(file.href, context)
    }
    return next(specifier, context)
  },
})
const { Server: WebSocketServer } = createRequire(import.meta.url)('ws')
const { DemoBackend } = await import('../../app/src/lib/demo.ts')

const PORT = Number(process.argv[2]) || 7499
const TOTAL = Number(process.argv[3]) || 153
const OPEN = Number(process.argv[4]) || 88
const LONG = 160 // messages in every tenth thread, for scrolling a long chat
const HOUR = 3600

const sockets = new Set()
const emit = (msg) => { for (const ws of sockets) ws.send(JSON.stringify(msg)) }
const demo = new DemoBackend(emit)
const bots = (await demo.rest('/api/roster')).bots.map((b) => b.profile)
const started = Date.now() / 1000
const TOPICS = ['Compare three desk lamps', 'Plan the week', 'Summary of chapter four', 'Draft a short reply', 'Find a quiet cafe', 'Check the train times']

const threads = Array.from({ length: TOTAL }, (_, i) => ({
  profile: bots[i % bots.length], id: `t${i}`, sessionId: `s-t${i}`, title: `${TOPICS[i % TOPICS.length]} ${i + 1}`,
  created: started - i * 2 * HOUR, archived: false, done: i >= OPEN,
}))
const byProfile = () => Object.fromEntries(bots.map((p) => [p, threads.filter((t) => t.profile === p).map(({ profile: _p, ...t }) => t)]))

function messages(index) {
  const pairs = (index % 10 === 0 ? LONG : 8) / 2
  const at = started - index * 2 * HOUR
  return Array.from({ length: pairs }, (_, n) => [
    { role: 'user', text: `Question ${n + 1} about ${TOPICS[index % TOPICS.length].toLowerCase()}`, timestamp: at - (pairs - n) * 120 },
    { role: 'assistant', text: `**Answer ${n + 1}.** Here is what I found, in a few lines so it wraps like a real answer does on the phone.\n\n- The first option is the simplest\n- The second one costs less\n- The third one lasts longest\n\nI would take the first, and check again next month.`, timestamp: at - (pairs - n) * 120 + 40 },
  ]).flat()
}

let log = []
let slow = { ms: 0, fail: false }
const note = (what, detail) => { log = [...log.slice(-499), { at: Date.now(), what, detail }] }

async function call({ profile, method, params }) {
  const thread = threads.findIndex((t) => t.sessionId === params?.session_id)
  note(method, params?.session_id ?? profile)
  if (thread < 0) return demo.call(profile, method, params ?? {})
  const rows = messages(thread)
  if (method === 'session.resume') {
    const cut = params.tail && rows.length > params.tail ? rows.length - (params.tail - (params.tail % 2)) : 0
    return { session_id: params.session_id, messages: rows.slice(cut), older: cut, execution_generation: 1, revision: 1 }
  }
  if (method === 'hub.history.older') {
    const before = Math.min(Number(params.before) || 0, rows.length)
    const start = Math.max(0, before - (Number(params.keep) || 80))
    return { messages: rows.slice(start, before), older: start }
  }
  return { ok: true }
}

async function rest(path, method, body) {
  const { pathname } = new URL(path, 'http://hub')
  if (pathname === '/test/log') { if (method === 'POST') log = []; return log }
  if (pathname === '/test/slow') return (slow = { ms: 0, fail: false, ...body })
  if (pathname === '/api/pair') return { ok: true }
  if (/^\/api\/(roster|routines\/all)$/.test(pathname)) {
    note('list', pathname)
    await new Promise((done) => setTimeout(done, slow.ms))
    if (slow.fail) throw new Error('Hermes: timeout')
  }
  if (pathname === '/api/threads') return { threads: byProfile() }
  if (pathname === '/api/threads/update') {
    const thread = threads.find((t) => t.id === body.id)
    if (thread) Object.assign(thread, body)
    return { ok: true }
  }
  if (pathname === '/api/notify') return { muted: {}, devices: [] }
  if (pathname === '/api/bot-edits') return { items: [] }
  if (pathname === '/api/chat/reads') return { reads: {} }
  if (pathname === '/api/phone-update') return { latest: null, released: null, approval: true }
  return demo.rest(path, body)
}

const DIST = process.env.TEST_DIST || fileURLToPath(new URL('../../app/dist/', import.meta.url))
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2', png: 'image/png', json: 'application/json' }
/** A file of the built web app, or null. */
async function page(path) {
  const { pathname } = new URL(path, 'http://hub')
  if (/^\/(api|test)\//.test(pathname)) return null
  const file = join(DIST, pathname === '/' ? 'index.html' : normalize(pathname))
  return {
    type: TYPES[extname(file).slice(1)] ?? 'application/octet-stream',
    // The mark a real hub puts on the page, so the app asks this one.
    data: await readFile(file).then((d) => (file.endsWith('index.html') ? String(d).replace('<head>', '<head><meta name="groove-hub">') : d)).catch(() => null),
  }
}

const server = createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c)).on('end', async () => {
    try {
      const file = await page(req.url)
      if (file) return void res.writeHead(file.data ? 200 : 404, { 'Content-Type': file.type }).end(file.data ?? '')
      const text = Buffer.concat(chunks).toString()
      const answer = await rest(req.url, req.method, text && req.headers['content-type']?.includes('json') ? JSON.parse(text) : undefined)
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer ?? {}))
    } catch (error) {
      res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: String(error) }))
    }
  })
})
new WebSocketServer({ server, path: '/api/ws' }).on('connection', (ws) => {
  sockets.add(ws)
  ws.send(JSON.stringify({ type: 'hello', heartbeat: true }))
  ws.on('close', () => sockets.delete(ws))
  ws.on('message', async (raw) => {
    const msg = JSON.parse(String(raw))
    if (msg.type === 'ping') return ws.send('{"type":"pong"}')
    if (!msg.id) return
    const result = await call(msg).catch((error) => ({ error: String(error) }))
    ws.send(JSON.stringify({ type: 'result', id: msg.id, result }))
  })
})
server.listen(PORT, '127.0.0.1', () => console.log(`Test hub on http://localhost:${PORT}/#pair=test: ${TOTAL} threads, ${OPEN} open`))
