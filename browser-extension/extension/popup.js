'use strict'

const api = globalThis.browser ?? globalThis.chrome
const $ = (id) => document.getElementById(id)
const EVERY_SITE = { origins: ['<all_urls>'] }
const SAID = {
  tabs: 'looked at the open tabs', page: 'read', picture: 'took a picture of', click: 'pressed', type: 'typed into', choose: 'chose in',
  scroll: 'scrolled', go: 'opened', back: 'went back on', new_tab: 'opened a new tab:', front: 'brought forward', close: 'closed a tab',
}
let now = null

const ask = (what, more = {}) => api.runtime.sendMessage({ ask: what, ...more })

function show(s) {
  if (!s || s.error) { $('state').textContent = s?.error || 'Something went wrong. Close this and open it again.'; return }
  now = s
  const ready = s.phase === 'ready'
  const { mode, keep, until } = s.access
  $('connect').hidden = s.linked
  $('waiting').hidden = !(s.linked && s.phase === 'waiting')
  $('offline').hidden = !(s.linked && (s.phase === 'off' || s.phase === 'connecting'))
  $('controls').hidden = !ready
  $('foot').hidden = !s.linked
  $('state').textContent = !s.linked ? 'Not connected' : ready
    ? (mode === 'off' || !s.site ? 'Connected. Bots can\'t use this browser.' : mode === 'all' ? 'Bots can use every tab' : !s.shared ? 'Pick the tabs bots can use' : `Bots can use ${s.shared} tab${s.shared === 1 ? '' : 's'}`)
    : s.phase === 'waiting' ? 'Waiting for you to allow it' : 'Trying to reach Ghost Bot'
  if (document.activeElement !== $('port')) $('port').value = s.port
  $('code').textContent = s.code
  document.querySelector(`#modes [value="${mode}"]`).checked = true
  $('grant').hidden = mode === 'off' || s.site
  $('this').hidden = mode !== 'tabs' || !s.site
  $('tab').textContent = s.tab?.closed ? 'Bots can\'t use this page' : s.tab?.title || s.tab?.url || ''
  $('share').checked = !!s.tab?.shared
  $('share').disabled = !s.tab || (!!s.tab.closed && !s.tab.shared)
  $('time').hidden = mode === 'off'
  $('keep').value = keep
  $('ends').hidden = mode === 'off' || !until
  if (until) $('ends').textContent = `Turns itself off at ${new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
  $('recent').hidden = !s.log.length
  $('log').replaceChildren(...s.log.map((row) => {
    const li = document.createElement('li')
    const text = document.createElement('span')
    const time = document.createElement('time')
    const what = SAID[row.what] ?? row.what
    const on = row.element ? ` "${row.element}"${row.site ? ` on ${row.site}` : ''}` : row.site ? ` ${row.site}` : ''
    text.textContent = row.ok ? `${row.bot} ${what}${on}` : `${row.bot} was stopped: ${row.message}`
    time.textContent = new Date(row.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    li.className = row.ok ? '' : 'no'
    li.append(text, time)
    return li
  }))
}

const refresh = () => ask('status').then(show, () => {})

/** The browser's own permission question. Asked straight from the press (it refuses otherwise), after the choice is on its
 * way: Firefox closes this popup to ask, and the background script then finds the choice already made. */
function permission() {
  if (!now?.site) api.permissions.request(EVERY_SITE).then(refresh, refresh)
}

$('link').addEventListener('click', () => { $('state').textContent = 'Connecting'; ask('link', { port: $('port').value }).then(show) })
$('unlink').addEventListener('click', () => ask('unlink').then(show))
$('modes').addEventListener('change', (e) => {
  const mode = e.target.value
  ask('access', { mode, keep: $('keep').value }).then(show)
  if (mode !== 'off') permission()
})
$('keep').addEventListener('change', () => ask('access', { mode: now.access.mode, keep: $('keep').value }).then(show))
$('share').addEventListener('change', (e) => ask('share', { tab: now.tab.id, on: e.target.checked }).then(show))
$('grant').addEventListener('click', permission)

refresh()
setInterval(refresh, 1500)
