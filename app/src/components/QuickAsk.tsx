/**
 * Ask from anywhere (Mac): the small floating box the Ask shortcut opens over any app (app/src-tauri/src/quick_ask.rs).
 * It has no hub connection of its own: Send (or Return) hands the question to the main window, which sends it like
 * a reply typed into a notification; the bot's answer arrives as a notification. ⌘Return also opens that bot's chat.
 *
 * Files and screenshots dropped on the box, or pictures pasted with ⌘V, go with the question. The bot list is the
 * box's own (macOS shows no pop-up menus in this kind of window), with each bot's picture.
 *
 * It is a slim bar, like Spotlight: one row, and the window grows with the question, the files and the bot list
 * (quick_ask_fit keeps its top edge where it is).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { ArrowUp, ChevronDown, FileText, X } from 'lucide-react'
import { addFiles, fileName, pickBot, type QuickBot } from '../lib/quickAsk'

interface QuickBots { bots: QuickBot[]; last: string | null; text: string }

/** The question field grows to this many pixels, then scrolls. */
const MAX_FIELD_HEIGHT = 220

function BotPicture({ bot, size }: { bot: QuickBot | undefined; size: number }) {
  if (!bot?.picture) return <span className="quick-ask-picture blank" style={{ width: size, height: size }} />
  return <img className="quick-ask-picture" src={bot.picture} width={size} height={size} alt="" draggable={false} />
}

export function QuickAsk() {
  const [bots, setBots] = useState<QuickBot[]>([])
  const [profile, setProfile] = useState('')
  const [text, setText] = useState('')
  const [files, setFiles] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const [dropping, setDropping] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const box = useRef<HTMLDivElement>(null)

  // The window follows the box's height.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => void invoke('quick_ask_fit', { height: Math.ceil(el.getBoundingClientRect().height) }).catch(() => undefined)
    const watch = new ResizeObserver(fit)
    watch.observe(el)
    fit()
    return () => watch.disconnect()
  }, [bots.length])

  // The field grows with the question.
  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_FIELD_HEIGHT)}px`
  }, [text])

  // Each opening: the bots, and text another app sent (Services > Ask Ghost Bot), which the shell keeps until now.
  const refresh = useCallback(async () => {
    setError('')
    setPicking(false)
    const got = await invoke<QuickBots>('quick_ask_bots').catch(() => ({ bots: [], last: null, text: '' }))
    setText(got.text)
    setFiles([])
    setBots(got.bots)
    // Each opening offers the default bot from Settings, else the one asked last.
    setProfile(pickBot(got.bots, '', got.last))
    window.setTimeout(() => field.current?.focus(), 0)
  }, [])

  useEffect(() => {
    void refresh()
    const off = listen('quick-ask-open', () => void refresh())
    return () => { void off.then((unlisten) => unlisten()) }
  }, [refresh])

  // Files dropped on the box arrive from the shell with their paths (the window's native drop).
  useEffect(() => {
    const offs = [
      listen<{ paths: string[] }>('tauri://drag-drop', (e) => { setDropping(false); setFiles((now) => addFiles(now, e.payload.paths)) }),
      listen('tauri://drag-enter', () => setDropping(true)),
      listen('tauri://drag-leave', () => setDropping(false)),
    ]
    return () => { offs.forEach((off) => void off.then((unlisten) => unlisten())) }
  }, [])

  // ⌘V of a picture (a screenshot copied with ⌘⌃⇧4): saved by the shell, then sent like a dropped file.
  const onPaste = async (e: React.ClipboardEvent) => {
    const pictures = Array.from(e.clipboardData.files)
    if (!pictures.length) return
    e.preventDefault()
    for (const picture of pictures) {
      try {
        const bytes = new Uint8Array(await picture.arrayBuffer())
        const path = await invoke<string>('quick_ask_paste', bytes, { headers: { 'x-name': picture.name || 'pasted.png' } })
        setFiles((now) => addFiles(now, [path]))
      } catch (err) {
        setError(String(err))
      }
    }
  }

  const send = async (openChat: boolean) => {
    if (busy || (!text.trim() && !files.length) || !profile) return
    setBusy(true)
    try {
      await invoke('quick_ask_send', { profile, text, files, openChat })
      setText('')
      setFiles([])
      setError('')
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const choose = (next: string) => {
    setProfile(next)
    setPicking(false)
    window.setTimeout(() => field.current?.focus(), 0)
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (picking) setPicking(false)
      else void invoke('quick_ask_hide')
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !picking) {
      e.preventDefault()
      void send(e.metaKey)
    }
  }

  const bot = bots.find((b) => b.profile === profile)
  if (!bots.length) {
    return (
      <div className="quick-ask" ref={box} onKeyDown={onKey}>
        <div className="quick-ask-empty">Open Ghost Bot once so the Ask box knows your bots. <kbd>Esc</kbd> closes this.</div>
      </div>
    )
  }
  const canSend = !busy && (Boolean(text.trim()) || files.length > 0)
  return (
    <div className={`quick-ask${dropping ? ' dropping' : ''}`} ref={box} onKeyDown={onKey}>
      <div className="quick-ask-row" data-tauri-drag-region>
        <button className="quick-ask-bot" onClick={() => setPicking((open) => !open)} aria-haspopup="listbox"
          aria-expanded={picking} aria-label={`Bot to ask: ${bot?.name ?? 'none'}`} title="Pick the bot to ask">
          <BotPicture bot={bot} size={26} />
          <span>{bot?.name ?? 'Pick a bot'}</span>
          <ChevronDown size={14} />
        </button>
        <textarea ref={field} className="quick-ask-field" value={text} rows={1} autoFocus disabled={busy}
          placeholder={bot ? `Ask ${bot.name}…` : 'Ask…'} aria-label="Your question"
          onChange={(e) => setText(e.target.value)} onPaste={(e) => void onPaste(e)} onFocus={() => setPicking(false)} />
        <button className="quick-ask-send" onClick={() => void send(false)} disabled={!canSend} aria-label="Send"
          title="Send (Return) · ⌘Return also opens the chat">
          <ArrowUp size={16} />
        </button>
      </div>
      {picking && (
        <div className="quick-ask-list" role="listbox" aria-label="Bots">
          {bots.map((b) => (
            <button key={b.profile} role="option" aria-selected={b.profile === profile}
              className={`quick-ask-option${b.profile === profile ? ' chosen' : ''}`} onClick={() => choose(b.profile)}>
              <BotPicture bot={b} size={26} />
              <span>{b.name}</span>
            </button>
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="quick-ask-files">
          {files.map((path) => (
            <span key={path} className="quick-ask-file">
              <FileText size={13} />
              <span>{fileName(path)}</span>
              <button onClick={() => setFiles((now) => now.filter((p) => p !== path))} aria-label={`Remove ${fileName(path)}`}>
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      {error && <div className="quick-ask-error" role="alert">{error}</div>}
      {dropping && <div className="quick-ask-drop"><span>Drop to send to {bot?.name ?? 'the bot'}</span></div>}
    </div>
  )
}
