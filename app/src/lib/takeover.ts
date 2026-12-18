/**
 * Take-over, shared by the PC and the iPhone: Owner sees a bot's own browser (or the whole PC) live and taps and
 * types in it. The hub streams JPEG pictures over /api/takeover and turns taps and keys into real input
 * (hub/groove_hub/takeover.py, desktop.py). While it is open the bot's browser (or every bot's computer) tools wait.
 * After 150 s with no input the hub stops the stream, and the viewer offers Continue.
 */
import { computerWord } from './hub'

export type TakeoverMode = 'browser' | 'desktop'

export interface TakeoverTab { id: string; title: string; url: string }

export type TakeoverIn =
  | { type: 'frame'; data: string; w: number; h: number }
  | { type: 'tabs'; tabs: TakeoverTab[]; current: string; browser?: string; mode?: TakeoverMode }
  | { type: 'clipboard'; text: string }
  | { type: 'error' | 'info' | 'idle'; text: string }

export type TakeoverOut =
  | { t: 'click' | 'down' | 'up'; x: number; y: number; button?: 'left' | 'right' }
  | { t: 'move'; x: number; y: number; pressed?: boolean }
  | { t: 'wheel'; x: number; y: number; dx?: number; dy: number }
  | { t: 'text'; text: string }
  | { t: 'key'; key: TakeoverKey }
  | { t: 'back' | 'reload' | 'closeTab' | 'ack' | 'done' | 'copy' }
  | { t: 'tab'; id: string }
  | { t: 'go'; url: string }

export const TAKEOVER_KEYS = ['Enter', 'Backspace', 'Tab', 'Escape', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
  'Home', 'End', 'PageUp', 'PageDown'] as const
export type TakeoverKey = (typeof TAKEOVER_KEYS)[number]
export const isTakeoverKey = (key: string): key is TakeoverKey => (TAKEOVER_KEYS as readonly string[]).includes(key)

/** What the app says for Owner when he taps Done on a card the bot started. */
export const TAKEOVER_DONE = "I'm done in the browser. Carry on."
/** What the app says for Owner when he taps Skip on a card. */
export const TAKEOVER_SKIP = "I'll skip that for now. Carry on without it, or tell me another way."

/** The WebSocket address for one bot's browser, or for the whole PC. The card's site goes along so a card opened
 *  after a hub restart still opens the page it was for. */
export const takeoverPath = (profile: string, mode: TakeoverMode = 'browser', card?: string, site?: string, watch = false, phone = false) =>
  `/api/takeover?profile=${encodeURIComponent(profile)}${mode === 'desktop' ? '&mode=desktop' : ''}${card ? '&card=' + encodeURIComponent(card) : ''}` +
  (card && site && mode === 'browser' ? '&site=' + encodeURIComponent(site) : '') + (watch && mode === 'browser' ? '&watch=1' : '') +
  // phone: a take-over from the iPhone lays the page out at phone size (KHA-114).
  (phone && !watch && mode === 'browser' ? '&phone=1' : '')

/** What Owner typed in the viewer's address bar, as an address the hub will open (https:// added), or '' if unusable. */
export function typedAddress(text: string): string {
  const t = text.trim()
  if (!t || /\s/.test(t)) return ''
  const url = /^https?:\/\//i.test(t) ? t : `https://${t}`
  try {
    const u = new URL(url)
    return u.hostname.includes('.') || u.hostname === 'localhost' ? u.href : ''
  } catch {
    return ''
  }
}

/** A still picture for the card (no lease, no input). 204 when there's nothing to show. */
export const takeoverPreviewPath = (profile: string, mode: TakeoverMode = 'browser') =>
  `/api/takeover/preview?profile=${encodeURIComponent(profile)}${mode === 'desktop' ? '&mode=desktop' : ''}`

/** desktopWhy: why the whole computer can't be shown (a permission it still needs), or empty. */
/** watch: the bot's browser (or the shared one it works in) is open, so Watch can show it (KHA-114). */
export interface TakeoverStatus { open: boolean; watch?: boolean; held: boolean; browser?: string; desktop?: boolean; desktopWhy?: string; desktopHeld?: boolean }

/** "Chrome · github.com" for the viewer's header. */
export function takeoverWhere(browser: string | undefined, url: string | undefined, mode: TakeoverMode): string {
  if (mode === 'desktop') return `Whole ${computerWord()}`
  const host = url ? pageHost(url) : ''
  return [browser, host].filter(Boolean).join(' · ') || 'Opening…'
}

/**
 * Typing as you go from a phone text field: what to send for the field going from `before` to `after`
 * (Backspaces for what was removed after the common start, then the new text).
 */
export function typedDiff(before: string, after: string): { back: number; text: string } {
  let i = 0
  const a = Array.from(before), b = Array.from(after)
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return { back: a.length - i, text: b.slice(i).join('') }
}

/** Where a tap at (px, py) inside a picture shown at (w, h) lands, from 0 to 1 over the page. */
export function pagePoint(px: number, py: number, w: number, h: number): { x: number; y: number } {
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  return { x: clamp(w ? px / w : 0), y: clamp(h ? py / h : 0) }
}

/** The page's host, for the viewer's header. */
export function pageHost(url: string): string {
  try {
    const u = new URL(url)
    return u.protocol.startsWith('http') ? u.hostname.replace(/^www\./, '') : url.slice(0, 40)
  } catch {
    return url.slice(0, 40)
  }
}

/**
 * One take-over connection. The hub sends a new picture only after the last one is shown (ack), so a slow phone
 * never falls behind.
 */
export class TakeoverLink {
  private ws: WebSocket | null = null
  private closedByUs = false

  constructor(private url: string, private on: { message: (m: TakeoverIn) => void; state: (s: 'connecting' | 'open' | 'closed') => void }) {}

  open(): void {
    this.closedByUs = false
    this.on.state('connecting')
    const ws = new WebSocket(this.url)
    this.ws = ws
    ws.onopen = () => this.on.state('open')
    ws.onmessage = (e) => {
      let msg: TakeoverIn
      try {
        msg = JSON.parse(String(e.data)) as TakeoverIn
      } catch {
        return
      }
      this.on.message(msg)
    }
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null
      this.on.state('closed')
    }
  }

  send(msg: TakeoverOut): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg))
  }

  /** Done: the hub gives the browser back to the bot at once. */
  finish(): void {
    this.send({ t: 'done' })
    this.close()
  }

  /** Leave without Done (closing the window): the bot waits a few minutes in case Owner comes back. */
  close(): void {
    this.closedByUs = true
    const ws = this.ws
    this.ws = null
    if (ws) setTimeout(() => ws.close(), 150)
  }

  get closedOnPurpose(): boolean {
    return this.closedByUs
  }
}
