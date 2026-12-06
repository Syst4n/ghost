/**
 * The Mac app's menu bar, Dock badge and menu-bar icon (app/src-tauri/src/mac_shell.rs).
 *
 * Replies typed into a Mac notification arrive as `groove-reply` events and are sent like typed messages.
 *
 * The page tells the shell about its bots whenever their names, work or unread state change; the shell sends menu
 * choices back as `groove-menu` events. The menu owns ⌘, ⌘N ⌘K ⌘I and ⌘1-9 on a Mac, so the page's own key handler
 * leaves those keys alone there (see menuOwnsKey).
 */
import { isMacDesktop, isTauri } from './hub'
import { useGroove } from './store'

const UPDATE_DELAY_MS = 300

export const hasMacMenu = () => isTauri() && isMacDesktop()

/** True for a shortcut the Mac menu bar already handles (the page must not run it a second time). */
export function menuOwnsKey(e: KeyboardEvent): boolean {
  if (!hasMacMenu() || !e.metaKey) return false
  return [',', 'n', 'k', 'i'].includes(e.key.toLowerCase()) || /^[1-9]$/.test(e.key)
}

/** What a menu item asks for: `settings`, `new-bot`, `search`, `info-panel` or `bot:<profile>`. */
export function runMenuAction(action: string) {
  const s = useGroove.getState()
  if (action === 'settings') s.set({ page: 'settings' })
  else if (action === 'new-bot') s.set({ newBotOpen: true })
  else if (action === 'search') s.set({ searchOpen: true })
  else if (action === 'info-panel') s.set({ panelOpen: !s.panelOpen })
  else if (action.startsWith('bot:')) {
    const profile = action.slice(4)
    if (s.bots.some((b) => b.profile === profile)) void s.openBot(profile)
  }
}

interface NotificationReply { profile: string; text: string }

function sendReply(reply: NotificationReply) {
  const s = useGroove.getState()
  void s.send(reply.profile, reply.text).catch((e: Error) => s.say(`Your reply to ${reply.profile} was not sent: ${e.message}`))
}

interface ShellBot { profile: string; name: string; working: boolean; unread: boolean }

function snapshot(): { bots: ShellBot[]; unread: number } {
  const s = useGroove.getState()
  const bots = s.bots.filter((b) => !b.hidden).map((b) => {
    const status = s.chats[b.profile]?.status
    return { profile: b.profile, name: b.name, working: Boolean(status && status !== 'idle'), unread: Boolean(s.unread[b.profile]) }
  })
  return { bots, unread: bots.filter((b) => b.unread).length }
}

/** Start keeping the Mac shell in step with the page. Returns a stop function. */
export function startMacShell(): () => void {
  if (!hasMacMenu()) return () => {}
  let last = ''
  let timer = 0
  let disposed = false
  let offMenu: (() => void) | undefined
  let offReply: (() => void) | undefined

  const push = () => {
    timer = 0
    const next = snapshot()
    const key = JSON.stringify(next)
    if (key === last) return
    last = key
    void import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('update_mac_shell', next))
      .catch((e) => console.warn('Mac menu update failed', e))
  }
  const schedule = () => { if (!timer) timer = window.setTimeout(push, UPDATE_DELAY_MS) }

  const offStore = useGroove.subscribe(schedule)
  schedule()
  void import('@tauri-apps/api/event')
    .then(({ listen }) => listen<string>('groove-menu', (e) => runMenuAction(e.payload)))
    .then((unlisten) => (disposed ? unlisten() : (offMenu = unlisten)))
    .catch(() => {})
  // Replies typed into a Mac notification: sent like a message typed in that bot's chat.
  void import('@tauri-apps/api/event')
    .then(({ listen }) => listen<NotificationReply>('groove-reply', (e) => sendReply(e.payload)))
    .then((unlisten) => {
      if (disposed) return unlisten()
      offReply = unlisten
      // Replies that launched the app came in before this listener: the shell kept them.
      return import('@tauri-apps/api/core').then(({ invoke }) => invoke<NotificationReply[]>('pending_replies'))
        .then((waiting) => waiting?.forEach(sendReply))
    })
    .catch(() => {})

  return () => {
    disposed = true
    offStore()
    offMenu?.()
    offReply?.()
    if (timer) window.clearTimeout(timer)
  }
}
