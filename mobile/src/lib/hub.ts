/**
 * Ghost Hub client for the iPhone app. Same wire protocol as the web/PC client (app/src/lib/hub.ts):
 * one WebSocket relays Hermes JSON-RPC and events per bot, REST covers what the hub stores.
 * What differs is the platform: no page URL or document, so the hub address comes from the pairing
 * link the PC shows, the token lives in the Keychain, and AppState replaces page visibility.
 */
import { AppState, Platform } from 'react-native'
import { fetch as nativeFetch } from 'expo/fetch'
import { File } from 'expo-file-system'
import type { Attachment } from '@shared/types'
import { DemoBackend } from '@shared/lib/demo'
import type { HubMessage, RpcError, ConnState } from '@shared/lib/hub'
import { getItem, setItem } from './storage'
import { setLiveHub } from '../../modules/ghost-live'

export type { HubMessage, ConnState }

export class HubError extends Error {
  constructor(public readonly rpc: RpcError) {
    super(rpc.message)
  }
}

type Listener = (msg: HubMessage) => void
type ConnListener = (state: ConnState) => void

const TOKEN_KEY = 'groove.hubToken'
const URL_KEY = 'groove.hubUrl'

/** Read a pairing link ("http://192.168.1.20:7430/#pair=abc") into the hub address and token. */
export function parsePairing(input: string): { base: string; token: string } {
  const value = input.trim()
  if (!/^https?:\/\//i.test(value)) throw new Error('Paste the full pairing link from your PC (it starts with http).')
  const hashAt = value.indexOf('#')
  const head = hashAt >= 0 ? value.slice(0, hashAt) : value
  const hash = hashAt >= 0 ? value.slice(hashAt + 1) : ''
  const origin = /^(https?:\/\/[^/?#]+)/i.exec(head)?.[1] ?? ''
  const token = new URLSearchParams(hash).get('pair') ?? ''
  if (!origin || !/^[\w-]+$/.test(token)) throw new Error('This pairing link has no code in it. Copy a fresh link from your PC.')
  return { base: origin, token }
}

async function checkPairing(base: string, token: string): Promise<boolean> {
  const res = await fetch(`${base}/api/pair`, { headers: { 'x-groove-token': token } })
  if (res.status === 401) return false
  if (!res.ok) throw new Error('The Ghost Hub could not check the pairing code. Try again.')
  return true
}

export class HubClient {
  private ws: WebSocket | null = null
  private seq = 0
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  private listeners = new Set<Listener>()
  private connListeners = new Set<ConnListener>()
  private backoff = 500
  private retry: ReturnType<typeof setTimeout> | undefined
  private probeOnWake?: () => void
  /** No connection was tried yet since the app started (see connect). */
  private firstAttempt = true
  private watching = false
  private closed = false
  private foreground = AppState.currentState === 'active'
  base = ''
  private token = ''
  demo: DemoBackend | null = null
  state: ConnState = 'connecting'

  /** Resolves once the saved pairing is read, so an upload made while the app is still opening (a photo from the
   *  Share Sheet on a cold start) waits for the PC's address instead of failing at once (KHA-50). */
  private loaded: Promise<void> | null = null

  start(): Promise<void> {
    this.loaded = this.load()
    return this.loaded
  }

  private async load(): Promise<void> {
    if (!this.watching) {
      this.watching = true
      AppState.addEventListener('change', (next) => {
        this.foreground = next === 'active'
        if (!this.foreground || this.closed || !this.token) return
        if (this.state === 'closed') this.connect()
        else this.probeOnWake?.()
      })
    }
    const [base, token] = await Promise.all([getItem(URL_KEY), getItem(TOKEN_KEY)])
    if (!base || !token) {
      this.useDemo()
      return
    }
    this.base = base
    this.token = token
    setLiveHub(base, token)
    this.connect()
  }

  /** Pair with the hub from the link the PC shows (Settings → Phone on the PC). */
  async pair(link: string): Promise<void> {
    const { base, token } = parsePairing(link)
    let valid = false
    try {
      valid = await checkPairing(base, token)
    } catch (failure) {
      if (failure instanceof TypeError) throw new Error(`Could not reach the Ghost Hub at ${base}. Check that this phone is on the same network as your PC.`)
      throw failure
    }
    if (!valid) throw new Error('This pairing code is invalid. Copy a fresh link from your PC.')
    await Promise.all([setItem(URL_KEY, base), setItem(TOKEN_KEY, token)])
    this.demo = null
    this.base = base
    this.token = token
    setLiveHub(base, token)
    this.connect()
  }

  async forget(): Promise<void> {
    await Promise.all([setItem(URL_KEY, null), setItem(TOKEN_KEY, null)])
    this.token = ''
    this.base = ''
    setLiveHub('', '')
    this.useDemo()
  }

  useDemo(): void {
    this.closed = true
    clearTimeout(this.retry)
    const socket = this.ws
    this.ws = null
    socket?.close()
    this.demo = new DemoBackend((msg) => {
      for (const l of this.listeners) l(msg)
    })
    this.emitConn('demo')
  }

  private connect(): void {
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return
    clearTimeout(this.retry)
    this.closed = false
    const wsUrl = this.base.replace(/^http/, 'ws') + `/api/ws?token=${encodeURIComponent(this.token)}`
    let ws: WebSocket
    try {
      ws = new WebSocket(wsUrl)
    } catch {
      this.emitConn('closed')
      return
    }
    this.ws = ws
    if (this.state !== 'closed') this.emitConn('connecting')
    let heartbeat = false
    let response: ReturnType<typeof setTimeout> | undefined
    let interval: ReturnType<typeof setInterval> | undefined
    const failed = () => disconnect(0, true)
    // The very first attempt after the app starts gives up after 4 s instead of 9 (KHA-55, 10 Dec 2026). Right after
    // an install or an update that first socket is the one most likely to hang without ever opening: iOS holds it
    // while it asks for (or re-checks) local network access, or while a VPN route such as Tailscale comes up, and a
    // fresh socket opened a moment later goes straight through. A healthy hub on the same network or tailnet opens in
    // well under a second (measured: the roster answers in 0.05 s once warm), so 4 s still leaves plenty of room; if
    // the way really is that slow, the cost is one retry half a second later, which then gets the usual 9 s. Only the
    // first attempt is shortened: every later one (a reconnect, the app back from the background) keeps 9 s, so a
    // slow link is never cut off over and over.
    const opening = setTimeout(failed, this.firstAttempt ? 4000 : 9000)
    this.firstAttempt = false
    // Two unanswered pings in a row (10 s each) before giving up: one slow answer from a busy hub flashed
    // "Reconnecting to your PC" on a healthy connection (4 Dec 2026).
    let missed = 0
    const probe = () => {
      if (!heartbeat || !this.foreground || this.ws !== ws || ws.readyState !== WebSocket.OPEN) return
      clearTimeout(response)
      try {
        ws.send('{"type":"ping"}')
        response = setTimeout(() => {
          missed += 1
          if (missed >= 2) failed()
          else probe()
        }, 10000)
      } catch {
        failed()
      }
    }
    this.probeOnWake = probe
    ws.onopen = () => {
      if (this.ws !== ws) return
      clearTimeout(opening)
      this.backoff = 500
      interval = setInterval(probe, 20000)
      this.emitConn('open')
    }
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return
      let msg: HubMessage
      try {
        msg = JSON.parse(String(ev.data))
      } catch {
        return
      }
      clearTimeout(response)
      missed = 0
      if (msg.type === 'hello') heartbeat = msg.heartbeat === true
      if (msg.type === 'pong') return
      if (msg.type === 'result') {
        const p = this.pending.get(msg.id)
        if (p) {
          this.pending.delete(msg.id)
          clearTimeout(p.timer)
          if (msg.error) p.reject(new HubError(msg.error))
          else p.resolve(msg.result)
        }
        return
      }
      for (const l of this.listeners) l(msg)
    }
    const disconnect = (code: number, closeSocket = false) => {
      clearTimeout(opening)
      clearTimeout(response)
      clearInterval(interval)
      if (this.ws !== ws) return
      this.ws = null
      this.probeOnWake = undefined
      if (closeSocket) ws.close()
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer)
        p.reject(new HubError({ message: 'hub_disconnected', kind: 'Disconnected' }))
        this.pending.delete(id)
      }
      if (code === 4401) {
        this.emitConn('unauthorized')
        return
      }
      this.emitConn('closed')
      if (!this.closed) {
        this.retry = setTimeout(() => this.connect(), this.backoff)
        this.backoff = Math.min(this.backoff * 2, 8000)
      }
    }
    ws.onclose = (ev) => disconnect(ev.code)
  }

  get isOpen(): boolean {
    return this.demo !== null || this.ws?.readyState === WebSocket.OPEN
  }

  on(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  onConnection(listener: ConnListener): () => void {
    this.connListeners.add(listener)
    listener(this.state)
    return () => this.connListeners.delete(listener)
  }

  private emitConn(state: ConnState) {
    this.state = state
    for (const l of this.connListeners) l(state)
  }

  call<T = any>(profile: string, method: string, params: Record<string, unknown> = {}, timeoutS = 60): Promise<T> {
    if (this.demo) return this.demo.call(profile, method, params) as Promise<T>
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new HubError({ message: 'hub_offline', kind: 'Offline' }))
        return
      }
      const id = ++this.seq
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new HubError({ message: 'timeout', kind: 'Timeout' }))
      }, (timeoutS + 5) * 1000)
      this.pending.set(id, { resolve, reject, timer })
      this.ws.send(JSON.stringify({ id, profile, method, params, timeout: timeoutS }))
    })
  }

  send(message: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message))
  }

  reply(profile: string, frame: Record<string, unknown>): void {
    this.ws?.send(JSON.stringify({ type: 'reply', profile, frame }))
  }

  /** timeoutMs: give up after that long (a screen can then show Try again instead of spinning forever). */
  async rest<T = any>(path: string, body?: unknown, method?: string, timeoutMs?: number): Promise<T> {
    if (this.demo) return this.demo.rest(path, body) as Promise<T>
    const abort = timeoutMs ? new AbortController() : null
    const timer = abort ? setTimeout(() => abort.abort(), timeoutMs) : null
    let res: Response
    try {
      res = await fetch(`${this.base}${path}`, {
        method: method ?? (body === undefined ? 'GET' : 'POST'),
        headers: { 'X-Groove-Token': this.token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: abort?.signal,
      })
    } catch (e) {
      if (abort?.signal.aborted) throw new HubError({ message: 'Your PC took too long to answer.', kind: 'Timeout' })
      throw e
    } finally {
      if (timer) clearTimeout(timer)
    }
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new HubError({ message: data?.error ?? `HTTP ${res.status}`, code: res.status })
    return data as T
  }

  /** Send a picked photo or file (a local file:// uri) to the hub; the reply is what /api/chat/send takes. */
  async upload(profile: string, pick: { uri: string; name: string; mime: string }): Promise<Attachment> {
    if (!this.base && this.loaded) await this.loaded
    if (Platform.OS === 'web' || this.demo) {
      const blob = await (await fetch(pick.uri)).blob()
      if (this.demo) return this.demo.upload(blob, pick.name) as Promise<Attachment>
      const res = await fetch(`${this.base}/api/upload?profile=${encodeURIComponent(profile)}&name=${encodeURIComponent(pick.name)}`, {
        method: 'POST', headers: { 'X-Groove-Token': this.token, 'Content-Type': pick.mime }, body: blob,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new HubError({ message: data?.error ?? `HTTP ${res.status}`, code: res.status })
      return data as Attachment
    }
    // expo/fetch streams the file from disk, so a large video does not have to fit in JS memory. A stalled upload
    // gives up after a while instead of spinning forever (KHA-50), so the composer shows it failed.
    const stop = new AbortController()
    const timer = setTimeout(() => stop.abort(), UPLOAD_TIMEOUT_MS)
    const res = await nativeFetch(`${this.base}/api/upload?profile=${encodeURIComponent(profile)}&name=${encodeURIComponent(pick.name)}`, {
      method: 'POST', headers: { 'X-Groove-Token': this.token, 'Content-Type': pick.mime || 'application/octet-stream' }, body: new File(pick.uri),
      signal: stop.signal,
    }).catch((e: Error) => { throw new HubError({ message: stop.signal.aborted ? 'The upload took too long. Check your PC is on and try again.' : e.message, code: 0 }) })
      .finally(() => clearTimeout(timer))
    const data = await res.json().catch(() => ({})) as { error?: string }
    if (!res.ok) throw new HubError({ message: data?.error ?? `HTTP ${res.status}`, code: res.status })
    return data as unknown as Attachment
  }

  /** A bot's photo: a picked image (local file:// uri) is sent to the PC, or `null` removes it. */
  async setAvatar(profile: string, pick: { uri: string; mime: string } | null): Promise<void> {
    if (this.demo) return
    const url = `${this.base}/api/avatar?profile=${encodeURIComponent(profile)}`
    const res = !pick
      ? await fetch(url, { method: 'DELETE', headers: { 'X-Groove-Token': this.token } })
      : Platform.OS === 'web'
        ? await fetch(url, { method: 'POST', headers: { 'X-Groove-Token': this.token, 'Content-Type': pick.mime }, body: await (await fetch(pick.uri)).blob() })
        : await nativeFetch(url, { method: 'POST', headers: { 'X-Groove-Token': this.token, 'Content-Type': pick.mime }, body: new File(pick.uri) })
    const data = await res.json().catch(() => ({})) as { error?: string }
    if (!res.ok) throw new HubError({ message: data?.error ?? `HTTP ${res.status}`, code: res.status })
  }

  /** Wake the way to the PC while you speak (Tailscale and TLS can take many seconds to come back after the phone
   *  was idle), so the recording goes straight through when you stop (KHA-53: the first one waited ~21 s). */
  warmSpeech(): void {
    if (this.demo || !this.base) return
    void nativeFetch(`${this.base}/api/stt`, { headers: { 'X-Groove-Token': this.token } }).catch(() => undefined)
  }

  /** A voice recording on this phone -> text, transcribed by Whisper on the PC (the audio never leaves your network). */
  async transcribe(uri: string, mime = 'audio/mp4'): Promise<{ text: string }> {
    if (this.demo) return { text: 'This is what you said. Once the phone is paired, your PC writes it out.' }
    const res = await nativeFetch(`${this.base}/api/stt?lang=auto`, {
      method: 'POST', headers: { 'X-Groove-Token': this.token, 'Content-Type': mime }, body: new File(uri),
    })
    const data = await res.json().catch(() => ({})) as { text?: string; error?: string }
    if (!res.ok) throw new HubError({ message: data?.error ?? `HTTP ${res.status}`, code: res.status })
    return { text: data.text ?? '' }
  }

  /** A token-carrying WebSocket address on the hub (the browser take-over uses its own socket). */
  socket(path: string): string {
    const sep = path.includes('?') ? '&' : '?'
    return `${this.base.replace(/^http/, 'ws')}${path}${sep}token=${encodeURIComponent(this.token)}`
  }

  /** Absolute, token-carrying URL for hub-served media (uploads, avatars, local files). */
  media(path: string): string {
    if (!path || /^(blob:|data:|https?:|file:)/.test(path) || this.demo) return path
    const sep = path.includes('?') ? '&' : '?'
    return `${this.base}${path}${sep}token=${encodeURIComponent(this.token)}`
  }

  /** Address and headers of a hub route, for a download iOS runs itself (lib/liveWait). Null in the demo. */
  request(path: string): { url: string; headers: Record<string, string> } | null {
    return this.demo || !this.base ? null : { url: `${this.base}${path}`, headers: { 'X-Groove-Token': this.token } }
  }

  /** A file a bot saved on the PC and named in its reply. */
  localFile(path: string): string {
    return this.media(`/api/file?path=${encodeURIComponent(path)}`)
  }

  /** The site's own logo, fetched and cached by the hub so the phone never contacts the site itself. */
  siteIcon(origin: string): string | null {
    return this.demo ? null : this.media(`/api/site-icon?origin=${encodeURIComponent(origin)}`)
  }
}

/** A shared photo or file that hasn't reached the PC in this long is reported as failed. */
const UPLOAD_TIMEOUT_MS = 180_000

export const hub = new HubClient()
