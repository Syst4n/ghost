import { copyText } from '../lib/nativeActions'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ClipboardCopy, ClipboardPaste, Eye, Globe, HelpCircle, Monitor, Plus, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react'
import { hub, computerWord, pasteKeys, isMacDesktop } from '../lib/hub'
import { answerCard } from '../lib/cardAnswer'
import { useGroove } from '../lib/store'
import {
  isTakeoverKey, pageHost, pagePoint, tabName, TAKEOVER_DONE, takeoverPath, takeoverWhere, TakeoverLink, typedAddress,
  type TakeoverIn, type TakeoverMode, type TakeoverTab,
} from '../lib/takeover'
import { Dialog } from './NewBotDialog'
import { useBrowserOpen, useBrowserPanel } from '../lib/browserPanel'
import { usePhoneLayout } from '../lib/phoneLayout'

/**
 * A bot's own browser (or the whole PC), live. Click and type in the picture as in a normal browser: the hub passes
 * it on. Zoom with the buttons, Ctrl + wheel or a trackpad pinch. The bot's browser tools (or every bot's computer
 * tools, for the whole PC) wait while this is open. After 2.5 minutes without input the stream pauses; Continue
 * picks it up. I'm done gives it back. Same features as the iPhone viewer.
 */
const WATCH_RETRY_MS = 3000

export function TakeoverDialog(props: TakeoverProps) {
  return <TakeoverView {...props} variant="dialog" />
}

type TakeoverProps = {
  profile: string; botName: string; fromCard: boolean; cardId?: string; site?: string; initialMode?: TakeoverMode
  /** The chat that raised the card, where I'm done is said (KHA-147). */
  chat?: string
  /** Watch (KHA-114): only look, the bot keeps working; Take over switches to a normal take-over. */
  watchOnly?: boolean; onClose: () => void; onDone?: () => void
}

/** The viewer itself. 'dialog': a window over the app (take-over cards, the phone layout). 'panel': the Mac's side panel
 *  next to the chat (KHA-114), where I'm done goes back to watching instead of closing. */
export function TakeoverView({ profile, botName, fromCard, cardId, chat, site, initialMode = 'browser', watchOnly = false, onClose, onDone, variant }:
  TakeoverProps & { variant: 'dialog' | 'panel' }) {
  const say = useGroove((s) => s.say)
  const [mode, setMode] = useState<TakeoverMode>(initialMode)
  const [watching, setWatching] = useState(watchOnly)
  const [frame, setFrame] = useState<{ src: string; w: number; h: number; n?: number } | null>(null)
  const [tabs, setTabs] = useState<{ list: TakeoverTab[]; current: string; browser: string }>({ list: [], current: '', browser: '' })
  const [state, setState] = useState<'connecting' | 'open' | 'closed'>('connecting')
  const [error, setError] = useState('')
  const [paused, setPaused] = useState('')
  const [help, setHelp] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [tick, setTick] = useState(0)
  const link = useRef<TakeoverLink | null>(null)
  const img = useRef<HTMLImageElement>(null)
  const pressed = useRef(false)
  const lastMove = useRef(0)
  const base = useRef(0)
  const screen = useRef<HTMLDivElement>(null)
  const zoomRef = useRef<(f: number) => void>(() => {})

  useEffect(() => {
    setFrame(null)
    setPaused('')
    setError('')
    const l = new TakeoverLink(hub.socket(takeoverPath(profile, mode, cardId, site, watching)), {
      message: (m: TakeoverIn) => {
        if (m.type === 'frame') setFrame({ src: `data:image/jpeg;base64,${m.data}`, w: m.w, h: m.h, n: m.n })
        else if (m.type === 'tabs') setTabs({ list: m.tabs, current: m.current, browser: m.browser ?? '' })
        else if (m.type === 'clipboard') {
          if (m.text) void copyText(m.text).then(() => say('Copied.'), () => say('Could not copy.'))
          else say('Nothing is selected on the page.')
        } else if (m.type === 'idle') setPaused(m.text)
        else if (m.type === 'error' || (m.type === 'info' && watching)) setError(m.text)
      },
      state: (st) => {
        setState(st)
        // A sharp screen shows twice the detail: ask for it, so the page's text isn't soft (KHA-151).
        if (st === 'open' && watching && window.devicePixelRatio > 1) l.send({ t: 'zoom', on: true })
      },
    })
    link.current = l
    l.open()
    return () => l.finish()
  }, [profile, mode, cardId, site, tick, say, watching])

  // Watching: the bot opens and closes its browser between steps, so a closed view looks again by itself.
  useEffect(() => {
    if (!watching || state !== 'closed' || paused) return
    const t = window.setTimeout(() => setTick((n) => n + 1), WATCH_RETRY_MS)
    return () => window.clearTimeout(t)
  }, [watching, state, paused])

  const at = (e: { clientX: number; clientY: number }) => {
    const r = img.current?.getBoundingClientRect()
    return r ? pagePoint(e.clientX - r.left, e.clientY - r.top, r.width, r.height) : { x: 0, y: 0 }
  }
  const done = () => {
    link.current?.finish()
    if (fromCard) void answerCard({ profile, chat }, TAKEOVER_DONE)
    onDone?.()
    if (variant === 'panel' && !fromCard) { setFrame(null); setZoom(1); setMode('browser'); setWatching(true) }
    else onClose()
  }
  // The same body in a window or in the Mac's side panel; the panel has its own slim head with a close button.
  const shell = (title: string, body: React.ReactNode) => variant === 'panel' ? (
    <section className="browser-panel" aria-label={title}>
      <header className="browser-panel-head" data-tauri-drag-region>
        <span className="browser-panel-live" aria-hidden="true" />
        <strong>{title}</strong>
        <button className="icon-btn ghost sm" onClick={onClose} aria-label="Close the browser panel"><X size={15} /></button>
      </header>
      {body}
    </section>
  ) : <Dialog title={title} onClose={onClose} wide>{body}</Dialog>
  const zoomBy = (f: number) => {
    if (zoom === 1 && img.current) base.current = img.current.clientWidth
    setZoom((z) => Math.min(4, Math.max(1, Math.round(z * f * 100) / 100)))
  }
  zoomRef.current = zoomBy
  // Ctrl + wheel and a trackpad pinch zoom the picture, not the whole app (needs a listener that may preventDefault).
  useEffect(() => {
    const el = screen.current
    if (!el) return
    const onWheel = (e: WheelEvent) => { if (e.ctrlKey) { e.preventDefault(); zoomRef.current(e.deltaY < 0 ? 1.1 : 1 / 1.1) } }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  const page = tabs.list.find((t) => t.id === tabs.current)
  const where = takeoverWhere(tabs.browser, page?.url, mode)
  // The address bar shows the page's address and opens what Owner types (Enter), like a normal browser.
  const [addr, setAddr] = useState('')
  const [editing, setEditing] = useState(false)
  useEffect(() => { if (!editing) setAddr(page?.url ?? '') }, [page?.url, editing])
  const go = () => {
    const url = typedAddress(addr)
    if (!url) { say('Type a web address, for example amazon.co.uk.'); return }
    link.current?.send({ t: 'go', url })
    setEditing(false)
    screen.current?.focus()
  }

  if (watching) return shell(`${botName}'s browser`, (
      <div className="takeover watching">
        <div className="takeover-bar">
          {tabs.list.length > 1 ? (
            <select className="field takeover-tabs" value={tabs.current} aria-label="Page"
              onChange={(e) => link.current?.send({ t: 'tab', id: e.target.value })}>
              {tabs.list.map((t) => <option key={t.id} value={t.id}>{t.title || pageHost(t.url)}</option>)}
            </select>
          ) : (
            <span className="takeover-host"><Globe size={13} /> {where}</span>
          )}
        </div>
        <div className="takeover-screen" aria-label={`${botName}'s browser, live`}>
          {frame ? <img src={frame.src} alt="" draggable={false} onLoad={() => link.current?.send({ t: 'ack', n: frame.n })} />
            : <div className="takeover-wait">{state === 'closed' || error ? `${botName} isn't in its browser right now. It shows here as soon as it opens a page.` : 'Opening the bot\'s browser…'}</div>}
          {paused && (
            <div className="takeover-paused">
              <strong>Paused</strong>
              <span>{paused}</span>
              <button className="pill-btn sm primary" onClick={() => setTick((t) => t + 1)}>Continue</button>
            </div>
          )}
        </div>
        {frame && error && <div className="takeover-note">{error}</div>}
        <div className="takeover-foot">
          <small>Watching. {botName} keeps working.</small>
          <button className="pill-btn sm primary" onClick={() => { link.current?.finish(); setFrame(null); setWatching(false) }}>Take over</button>
        </div>
      </div>
  ))

  return shell(`${botName}'s ${mode === 'desktop' ? computerWord() : 'browser'}`, (
      <div className="takeover">
        <div className="takeover-bar">
          {mode === 'browser' && <>
            <button className="icon-btn ghost sm" aria-label="Back" onClick={() => link.current?.send({ t: 'back' })}><ArrowLeft size={15} /></button>
            <button className="icon-btn ghost sm" aria-label="Reload" onClick={() => link.current?.send({ t: 'reload' })}><RotateCw size={15} /></button>
          </>}
          {mode === 'desktop' && tabs.list.length > 1 ? (
            <select className="field takeover-tabs" value={tabs.current} aria-label="Screen"
              onChange={(e) => link.current?.send({ t: 'tab', id: e.target.value })}>
              {tabs.list.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          ) : (
            <span className="takeover-host">{mode === 'desktop' ? <Monitor size={13} /> : <Globe size={13} />} {where}</span>
          )}
          <span className="takeover-tools">
            <button className="icon-btn ghost sm" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => zoomBy(1 / 1.25)}><ZoomOut size={15} /></button>
            <button className="icon-btn ghost sm" aria-label="Zoom in" disabled={zoom >= 4} onClick={() => zoomBy(1.25)}><ZoomIn size={15} /></button>
            <button className="icon-btn ghost sm" aria-label={`Paste from this ${isMacDesktop() ? 'Mac' : 'PC'}`} onClick={() => void navigator.clipboard.readText().then((text) => { if (text) link.current?.send({ t: 'text', text }) }, () => say(`Use ${pasteKeys()} in the picture to paste.`))}><ClipboardPaste size={15} /></button>
            <button className="icon-btn ghost sm" aria-label="Copy the selected text" onClick={() => link.current?.send({ t: 'copy' })}><ClipboardCopy size={15} /></button>
            <button className="pill-btn sm ghost" onClick={() => { setZoom(1); setMode(mode === 'desktop' ? 'browser' : 'desktop') }}>
              {mode === 'desktop' ? `${botName}'s browser` : `Whole ${computerWord()}`}
            </button>
            <button className="icon-btn ghost sm" aria-label="How this works" aria-pressed={help} onClick={() => setHelp((h) => !h)}><HelpCircle size={15} /></button>
          </span>
        </div>
        {mode === 'browser' && tabs.list.length > 0 && (
          <div className="takeover-strip">
            <div className="takeover-strip-tabs" role="tablist" aria-label="Open tabs">
              {tabs.list.map((t) => (
                <span key={t.id} className={`takeover-tab${t.id === tabs.current ? ' on' : ''}`}>
                  <button role="tab" aria-selected={t.id === tabs.current} onClick={() => link.current?.send({ t: 'tab', id: t.id })}>{tabName(t)}</button>
                  <button aria-label={`Close ${tabName(t)}`} onClick={() => link.current?.send({ t: 'shutTab', id: t.id })}><X size={12} /></button>
                </span>
              ))}
            </div>
            <button className="icon-btn ghost sm" aria-label="New tab" onClick={() => link.current?.send({ t: 'newTab' })}><Plus size={15} /></button>
          </div>
        )}
        {mode === 'browser' && (
          <form className="takeover-address" onSubmit={(e) => { e.preventDefault(); go() }}>
            <Globe size={13} />
            <input className="field" value={addr} aria-label="Address" placeholder="Type a web address" spellCheck={false} autoComplete="off"
              onFocus={(e) => { setEditing(true); e.currentTarget.select() }} onBlur={() => setEditing(false)}
              onKeyDown={(e) => { if (e.key === 'Escape') { setEditing(false); setAddr(page?.url ?? ''); e.currentTarget.blur() } }}
              onChange={(e) => setAddr(e.target.value)} />
          </form>
        )}
        {help && (
          <div className="takeover-help">
            Click, scroll and type in the picture as usual; paste with {pasteKeys()}. Zoom with the buttons, Ctrl + wheel or a trackpad pinch.
            {mode === 'desktop' ? ` This is your whole ${computerWord()}: every bot waits with its mouse and keyboard while you\'re here, but can still look at the screen.` : ` ${botName}'s browser runs without a window, so it only shows up here.`}
            {' '}After 2.5 minutes without input this pauses, so it doesn't keep streaming.
          </div>
        )}
        <div className={`takeover-screen${zoom > 1 ? ' zoomed' : ''}`} ref={screen} tabIndex={0} aria-label="The bot's screen. Click and type here."
          onKeyDown={(e) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return // shortcuts stay the app's; paste comes through onPaste
            if (isTakeoverKey(e.key)) link.current?.send({ t: 'key', key: e.key })
            else if (e.key.length === 1) link.current?.send({ t: 'text', text: e.key })
            else return
            e.preventDefault()
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text')
            if (text) link.current?.send({ t: 'text', text })
            e.preventDefault()
          }}>
          {frame ? (
            <>
              <img ref={img} src={frame.src} alt="" draggable={false} style={zoom > 1 && base.current ? { width: base.current * zoom } : undefined}
                onLoad={() => link.current?.send({ t: 'ack', n: frame.n })}
                onContextMenu={(e) => { e.preventDefault(); link.current?.send({ t: 'click', ...at(e), button: 'right' }) }}
                onPointerDown={(e) => { if (e.button !== 0) return; (e.currentTarget.closest('.takeover-screen') as HTMLElement).focus(); pressed.current = true; link.current?.send({ t: 'down', ...at(e) }) }}
                onPointerUp={(e) => { if (e.button !== 0) return; pressed.current = false; link.current?.send({ t: 'up', ...at(e) }) }}
                onPointerMove={(e) => {
                  if (Date.now() - lastMove.current < 50) return
                  lastMove.current = Date.now()
                  link.current?.send({ t: 'move', ...at(e), pressed: pressed.current })
                }}
                onWheel={(e) => {
                  if (e.ctrlKey) return // zoom, handled above
                  link.current?.send({ t: 'wheel', ...at(e), dx: e.deltaX, dy: e.deltaY })
                }} />
            </>
          ) : (
            <div className="takeover-wait">{error || (state === 'closed' ? 'The connection closed.' : mode === 'desktop' ? `Opening the ${computerWord()}'s screen…` : 'Opening the bot\'s browser…')}</div>
          )}
          {paused && (
            <div className="takeover-paused">
              <strong>Paused</strong>
              <span>{paused} {botName} still waits for you for a few minutes.</span>
              <button className="pill-btn sm primary" onClick={() => setTick((t) => t + 1)}>Continue</button>
            </div>
          )}
        </div>
        {frame && error && <div className="takeover-note">{error}</div>}
        <div className="takeover-foot">
          <small>{botName} waits while you're here. What you type goes straight to the {mode === 'desktop' ? computerWord() : 'page'}, not to the chat.</small>
          <button className="pill-btn sm primary" onClick={done}>I'm done</button>
        </div>
      </div>
  ))
}

/** "Watch" on a working bot's status line (KHA-114): shows while its browser is open. On the Mac it opens the side
 *  panel next to the chat (it also opens by itself when the bot starts browsing); in the phone layout a window. */
export function WatchButton({ profile, botName }: { profile: string; botName: string }) {
  const open = useBrowserOpen(profile, true)
  const phone = usePhoneLayout()
  const shown = useBrowserPanel((s) => s.shown === profile)
  const [viewing, setViewing] = useState(false)
  return (
    <>
      {open && !(shown && !phone) && (
        <button className="pill-btn sm ghost watch-btn" aria-label={`Watch ${botName}'s browser`}
          onClick={() => phone ? setViewing(true) : useBrowserPanel.getState().show(profile)}>
          <Eye size={13} /> Watch
        </button>
      )}
      {/* Portaled to the page: inside the transcript the window was placed in the chat column and ran off its right
          edge (Owner, 18 Dec 2026). */}
      {viewing && createPortal(
        <TakeoverDialog profile={profile} botName={botName} fromCard={false} watchOnly onClose={() => setViewing(false)} />,
        document.body,
      )}
    </>
  )
}
