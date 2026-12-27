// Ghost Bot Browser Control: keeps one connection to the Ghost Bot hub on this computer and carries out what a bot asks
// for, but only in the tabs the owner opened up in the popup. Every request is checked here, in the browser, so the
// owner's choice holds whatever the hub or a bot says.
'use strict'

const api = globalThis.browser ?? globalThis.chrome
const button = api.action ?? api.browserAction
const DEFAULT_PORT = 7430
const PING_MS = 20_000 // also keeps Chrome's service worker awake while connected
const RETRY_MS = [1000, 3000, 10_000, 30_000]
const HOUR = 60 * 60 * 1000
const LOAD_MS = 20_000
const LOG_MAX = 30
const EVERY_SITE = { origins: ['<all_urls>'] }

let socket = null
let phase = 'off' // off | connecting | waiting (owner must allow it in Ghost Bot) | ready
let retry = 0
let retryTimer = null
let hubHosts = [] // host:port addresses of Ghost Bot itself: bots may never open those

// ------------------------------------------------------------------ what the owner chose

async function saved() {
  const s = await api.storage.local.get(['id', 'key', 'code', 'port', 'linked', 'access'])
  return { port: DEFAULT_PORT, linked: false, access: null, ...s }
}

/** { mode: 'off'|'tabs'|'all', until: epoch ms or null, keep: 'hour'|'session'|'always' }. A choice that ends with the
 * browser lives in session storage, which the browser itself empties when it closes. */
async function access() {
  const off = { mode: 'off', until: null, keep: 'hour' }
  const now = (await api.storage.session.get('access')).access ?? (await saved()).access
  if (!now || (now.until && now.until <= Date.now())) return off
  return now
}

async function setAccess(mode, keep) {
  const next = { mode, keep, until: keep === 'hour' ? Date.now() + HOUR : null }
  if (mode === 'off') {
    await Promise.all([api.storage.session.remove(['access', 'tabs']), api.storage.local.remove('access')])
  } else if (keep === 'always') {
    await Promise.all([api.storage.session.remove('access'), api.storage.local.set({ access: next })])
  } else {
    await Promise.all([api.storage.session.set({ access: next }), api.storage.local.remove('access')])
  }
  if (next.until && mode !== 'off') api.alarms.create('expire', { when: next.until + 500 })
  await announce()
}

const sharedTabs = async () => (await api.storage.session.get('tabs')).tabs ?? []
const openedTabs = async () => (await api.storage.session.get('opened')).opened ?? []

async function shareTab(id, on) {
  const tabs = (await sharedTabs()).filter((t) => t !== id)
  if (on) tabs.push(id)
  await api.storage.session.set({ tabs })
  await announce()
}

const siteAccess = () => api.permissions.contains(EVERY_SITE)

/** Why bots can't use this address, or '' when they can. */
function closedAddress(url) {
  let u
  try { u = new URL(url) } catch { return 'That is not a web address.' }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Bots can only use normal web pages (http and https).'
  if (u.username || u.password) return 'Addresses with a password in them are not allowed.'
  if (hubHosts.includes(u.host) || u.port === String(hubPort)) return 'That is Ghost Bot itself. Bots can\'t use its own pages.'
  return ''
}
let hubPort = DEFAULT_PORT

function fail(message) { return Object.assign(new Error(message), { plain: true }) }

async function allowedTabs() {
  const { mode } = await access()
  if (mode === 'off') throw fail('The owner has not opened this browser to bots. They can do it with the Ghost Bot button in the browser\'s toolbar.')
  if (!(await siteAccess())) throw fail('The browser has not given the Ghost Bot extension permission to use web pages yet. The owner can allow it from the Ghost Bot button in the toolbar.')
  const picked = mode === 'tabs' ? await sharedTabs() : null
  return (await api.tabs.query({})).filter((t) => !t.incognito && (!picked || picked.includes(t.id)))
}

async function allowedTab(id) {
  const tab = (await allowedTabs()).find((t) => t.id === Number(id))
  if (!tab) throw fail(`Tab ${id} is not open to bots. Look at "tabs" for the ones that are.`)
  return tab
}

// ------------------------------------------------------------------ working in a page

function settled(id) {
  return new Promise((resolve) => {
    let quiet
    const done = () => { clearTimeout(quiet); clearTimeout(limit); api.tabs.onUpdated.removeListener(seen); resolve() }
    const check = async () => {
      const tab = await api.tabs.get(id).catch(() => null)
      if (!tab || tab.status === 'complete') done()
    }
    const seen = (changed, info) => {
      if (changed !== id || !info.status) return
      clearTimeout(quiet)
      if (info.status === 'complete') quiet = setTimeout(done, 400)
    }
    const limit = setTimeout(done, LOAD_MS)
    api.tabs.onUpdated.addListener(seen)
    quiet = setTimeout(check, 600)
  })
}

/** Runs one of page.js's functions in a tab. Returns [{ frame, value }]. */
async function inPage(tabId, name, args, frame) {
  const target = frame === undefined ? { tabId, allFrames: true } : { tabId, frameIds: [frame] }
  await api.scripting.executeScript({ target, files: ['page.js'] })
  const rows = await api.scripting.executeScript({
    target, args: [name, args], func: (fn, a) => globalThis.__ghostBotPage[fn](...a),
  })
  return rows.filter((r) => r.result).map((r) => ({ frame: r.frameId, value: r.result }))
}

/** "7-12" is thing 12 in frame 7; "12" is in the page itself. */
function place(ref) {
  const hit = /^(?:(\d+)-)?(\d+)$/.exec(String(ref ?? '').replace(/[[\]\s]/g, ''))
  if (!hit) throw fail('Give the number shown in [brackets] when you read the page.')
  return { frame: Number(hit[1] ?? 0), ref: Number(hit[2]) }
}

async function openPage(id) {
  const tab = await allowedTab(id)
  const why = closedAddress(tab.url || '')
  if (why) throw fail(why)
  const main = (await inPage(tab.id, 'check', [], 0))[0]?.value
  if (main?.hub) throw fail('That is Ghost Bot itself. Bots can\'t use its own pages.')
  return tab
}

const view = (t) => ({ tab: t.id, title: t.title, url: t.url, front: t.active, loading: t.status === 'loading' || undefined })

const DO = {
  async tabs() {
    const { mode } = await access()
    return { tabs: (await allowedTabs()).filter((t) => !closedAddress(t.url || '')).map(view), open_to_bots: mode === 'all' ? 'every tab' : 'only the tabs the owner picked' }
  },

  async page({ tab, from = 0, find = '' }) {
    const t = await openPage(tab)
    const frames = await inPage(t.id, 'read', [])
    frames.sort((a, b) => a.frame - b.frame)
    let lines = frames.flatMap(({ frame, value }) => (frame && value.lines.length
      ? ['--- embedded page ---', ...value.lines.map((l) => l.replace(/\[(\d+)\] /g, `[${frame}-$1] `))] : value.lines))
    if (find) lines = lines.filter((l) => l.toLowerCase().includes(String(find).toLowerCase()))
    const text = lines.join('\n')
    const start = Math.max(0, Number(from) || 0)
    const part = text.slice(start, start + 12_000)
    const end = start + part.length
    return { ...view(await api.tabs.get(t.id)), text: part, ...(end < text.length ? { more_from: end, length: text.length } : {}) }
  },

  async picture({ tab }) {
    const t = await openPage(tab)
    if (!t.active) throw fail('A picture only works for the tab in front. Read the page instead, or use "front" first.')
    return { ...view(t), image: await api.tabs.captureVisibleTab(t.windowId, { format: 'jpeg', quality: 70 }) }
  },

  async click({ tab, ref, element }) {
    const t = await openPage(tab)
    const at = place(ref)
    const out = (await inPage(t.id, 'click', [at.ref, element], at.frame))[0]?.value
    if (!out || out.error) throw fail(out?.error || 'The page did not answer. Read it again.')
    if (out.open) { // a link that opens a new tab: made here, because a page may not open one without a real click
      const why = closedAddress(out.open)
      if (why) throw fail(why)
      const made = await api.tabs.create({ url: out.open, active: false, openerTabId: t.id, windowId: t.windowId })
      await adopt(made.id)
      await settled(made.id)
      return { done: `pressed "${out.label}", which opened a new tab`, ...view(await api.tabs.get(made.id)) }
    }
    await settled(t.id)
    return { done: `pressed "${out.label}"`, ...view(await api.tabs.get(t.id)) }
  },

  async type({ tab, ref, element, text, submit }) {
    const t = await openPage(tab)
    const at = place(ref)
    const out = (await inPage(t.id, 'type', [at.ref, element, String(text ?? ''), !!submit], at.frame))[0]?.value
    if (!out || out.error) throw fail(out?.error || 'The page did not answer. Read it again.')
    if (submit) await settled(t.id)
    return { done: `typed into "${out.label}"${submit ? ' and pressed Enter' : ''}`, ...view(await api.tabs.get(t.id)) }
  },

  async choose({ tab, ref, element, text }) {
    const t = await openPage(tab)
    const at = place(ref)
    const out = (await inPage(t.id, 'choose', [at.ref, element, String(text ?? '')], at.frame))[0]?.value
    if (!out || out.error) throw fail(out?.error || 'The page did not answer. Read it again.')
    return { done: `chose "${out.chosen}" in "${out.label}"`, ...view(await api.tabs.get(t.id)) }
  },

  async scroll({ tab, text }) {
    const t = await openPage(tab)
    const out = (await inPage(t.id, 'scroll', [String(text || 'down')], 0))[0]?.value
    return { done: 'scrolled', ...out, ...view(t) }
  },

  async go({ tab, url }) {
    const t = await allowedTab(tab)
    const why = closedAddress(url) || (t.url && /^https?:/.test(t.url) ? closedAddress(t.url) : '')
    if (why) throw fail(why)
    await api.tabs.update(t.id, { url })
    await settled(t.id)
    return { done: 'opened the address', ...view(await api.tabs.get(t.id)) }
  },

  async back({ tab }) {
    const t = await openPage(tab)
    // Chrome's goBack skips pages the owner never clicked in, so the page goes back itself there.
    if (browserName() === 'Firefox') await api.tabs.goBack(t.id)
    else await inPage(t.id, 'back', [], 0)
    await settled(t.id)
    return { done: 'went back', ...view(await api.tabs.get(t.id)) }
  },

  async new_tab({ url }) {
    await allowedTabs()
    if ((await access()).mode !== 'all') throw fail('The owner opened only some tabs to bots, so you can\'t open new ones. Use a tab from "tabs".')
    const why = closedAddress(url)
    if (why) throw fail(why)
    const made = await api.tabs.create({ url, active: false })
    await adopt(made.id)
    await settled(made.id)
    return { done: 'opened a new tab behind the one the owner is on', ...view(await api.tabs.get(made.id)) }
  },

  async front({ tab }) {
    const t = await openPage(tab)
    await api.tabs.update(t.id, { active: true })
    return { done: 'brought the tab to the front of its window', ...view(await api.tabs.get(t.id)) }
  },

  async close({ tab }) {
    const t = await allowedTab(tab)
    if (!(await openedTabs()).includes(t.id)) throw fail('You can only close tabs a bot opened. The owner closes their own.')
    await api.tabs.remove(t.id)
    return { done: 'closed the tab' }
  },
}

/** A tab a bot opened: it may close it again, and it is open to bots when tabs are picked one by one. */
async function adopt(id) {
  await api.storage.session.set({ opened: [...(await openedTabs()), id] })
  if ((await access()).mode === 'tabs') await shareTab(id, true)
}

async function note(bot, what, args, ok, message) {
  const tab = args.tab ? await api.tabs.get(Number(args.tab)).catch(() => null) : null
  let site = ''
  try { site = new URL(args.url || tab?.url || '').hostname.replace(/^www\./, '') } catch { /* no page */ }
  const log = (await api.storage.session.get('log')).log ?? []
  log.unshift({ at: Date.now(), bot, what, site, element: String(args.element || '').slice(0, 60), ok, ...(ok ? {} : { message }) })
  await api.storage.session.set({ log: log.slice(0, LOG_MAX) })
}

async function run(msg) {
  const args = msg.args && typeof msg.args === 'object' ? msg.args : {}
  const bot = String(msg.bot || 'A bot').slice(0, 40)
  let answer
  try {
    if (!Object.hasOwn(DO, msg.what)) throw fail(`This extension can't do "${msg.what}". It may need an update.`)
    if (args.tab !== undefined && msg.what !== 'close') {
      const t = await allowedTab(args.tab)
      if (!closedAddress(t.url || '')) inPage(t.id, 'mark', [`Ghost Bot: ${bot} is using this tab`], 0).catch(() => {})
    }
    answer = { t: 'done', id: msg.id, ok: true, result: await DO[msg.what](args) }
  } catch (e) {
    const why = e?.plain ? e.message : `The browser refused: ${e?.message || e}`
    answer = { t: 'done', id: msg.id, ok: false, error: why.slice(0, 400) }
  }
  await note(bot, String(msg.what), args, answer.ok, answer.error)
  return answer
}

// ------------------------------------------------------------------ the connection to the hub

function browserName() {
  if (/Firefox\//.test(navigator.userAgent)) return 'Firefox'
  if (/Edg\//.test(navigator.userAgent)) return 'Microsoft Edge'
  const brands = (navigator.userAgentData?.brands ?? []).map((b) => b.brand)
  return ['Brave', 'Opera', 'Vivaldi', 'Google Chrome'].find((n) => brands.includes(n)) ?? 'Chrome'
}

const random = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('')

async function identity() {
  const s = await saved()
  if (s.id && s.key) return s
  const made = { id: random(8), key: random(32), code: String(crypto.getRandomValues(new Uint32Array(1))[0] % 10_000).padStart(4, '0') }
  await api.storage.local.set(made)
  return { ...s, ...made }
}

const send = (msg) => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg)) }

async function announce() {
  const a = await access()
  const allowed = await siteAccess()
  send({ t: 'state', mode: allowed ? a.mode : 'off', until: a.until, tabs: a.mode === 'tabs' ? (await sharedTabs()).length : null })
  await badge(a.mode !== 'off' && allowed)
}

async function badge(on) {
  const live = on && phase === 'ready'
  await button.setBadgeText({ text: live ? 'ON' : '' })
  await button.setBadgeBackgroundColor({ color: '#ff7a1a' })
  await button.setTitle({ title: live ? 'Ghost Bot: bots can use this browser' : 'Ghost Bot: bots can\'t use this browser' })
}

async function connect() {
  clearTimeout(retryTimer)
  if (socket || phase === 'connecting') return
  phase = 'connecting'
  const me = await identity()
  if (!me.linked) { phase = 'off'; return }
  hubPort = me.port
  const ws = new WebSocket(`ws://127.0.0.1:${me.port}/api/browsers/link`)
  socket = ws
  ws.onopen = () => send({ t: 'hello', id: me.id, key: me.key, code: me.code, name: browserName(), version: api.runtime.getManifest().version })
  ws.onmessage = async (event) => {
    let msg
    try { msg = JSON.parse(event.data) } catch { return }
    if (msg.t === 'waiting') { phase = 'waiting'; retry = 0; await badge(false) }
    if (msg.t === 'ready') { phase = 'ready'; retry = 0; hubHosts = Array.isArray(msg.closed) ? msg.closed.map(String) : []; await announce() }
    if (msg.t === 'removed') { await api.storage.local.set({ linked: false }); await setAccess('off', 'hour'); ws.close() }
    if (msg.t === 'do' && phase === 'ready') send(await run(msg))
  }
  ws.onclose = async () => {
    if (socket !== ws) return
    socket = null
    phase = 'off'
    await badge(false)
    if (!(await saved()).linked) return
    retryTimer = setTimeout(connect, RETRY_MS[Math.min(retry++, RETRY_MS.length - 1)])
  }
}

setInterval(async () => {
  send({ t: 'ping' })
  const chosen = (await api.storage.session.get('access')).access
  if (chosen?.until && chosen.until <= Date.now()) await setAccess('off', 'hour')
}, PING_MS)

api.alarms.create('wake', { periodInMinutes: 1 })
api.alarms.onAlarm.addListener(async ({ name }) => {
  if (name === 'expire' && (await access()).mode === 'off') await setAccess('off', 'hour')
  await connect()
})
api.runtime.onStartup.addListener(() => connect())
api.runtime.onInstalled.addListener(() => connect())
api.permissions.onAdded.addListener(() => announce())
api.permissions.onRemoved.addListener(() => announce())
api.tabs.onRemoved.addListener(async (id) => {
  if ((await sharedTabs()).includes(id)) await shareTab(id, false)
  const opened = await openedTabs()
  if (opened.includes(id)) await api.storage.session.set({ opened: opened.filter((t) => t !== id) })
})

// ------------------------------------------------------------------ the popup

async function status() {
  const s = await identity()
  const [tab] = await api.tabs.query({ active: true, currentWindow: true })
  const closed = tab ? closedAddress(tab.url || '') : 'No tab'
  return {
    phase, linked: s.linked, code: s.code, port: s.port, browser: browserName(), access: await access(), site: await siteAccess(),
    tab: tab && { id: tab.id, title: tab.title, url: tab.url, closed, shared: (await sharedTabs()).includes(tab.id) },
    shared: (await sharedTabs()).length, log: (await api.storage.session.get('log')).log ?? [],
  }
}

const POPUP = {
  status,
  async link({ port }) {
    const p = Number(port)
    await api.storage.local.set({ linked: true, port: p > 0 && p < 65536 ? p : DEFAULT_PORT })
    retry = 0
    const old = socket
    socket = null
    phase = 'off'
    old?.close()
    await connect()
    return status()
  },
  async unlink() {
    send({ t: 'bye' })
    await api.storage.local.set({ linked: false })
    await setAccess('off', 'hour')
    socket?.close()
    return status()
  },
  async access({ mode, keep }) { await setAccess(mode, keep); return status() },
  async share({ tab, on }) { await shareTab(tab, on); return status() },
}

api.runtime.onMessage.addListener((msg, sender, reply) => {
  // Only this extension's own popup, never a script inside a web page.
  if (sender.id !== api.runtime.id || !sender.url?.startsWith(api.runtime.getURL('')) || !Object.hasOwn(POPUP, msg?.ask)) return false
  POPUP[msg.ask](msg).then(reply, (e) => reply({ error: String(e?.message || e) }))
  return true
})

connect()
