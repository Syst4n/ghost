/**
 * Ask from anywhere (Mac): the small floating box the Ask shortcut opens over any app (app/src-tauri/src/quick_ask.rs).
 * It goes away when you click elsewhere, unless that click drags files to it. It has no hub connection of its own: Send (or Return) hands the question to the main window, which sends it like
 * a reply typed into a notification; the bot's answer arrives as a notification. ⌘Return (Ctrl+Enter on Windows) also
 * opens that bot's chat. The same box runs on a Mac and on Windows; only the window differs (quick_ask_*.rs).
 *
 * Files and screenshots dropped on the box, or pictures pasted with ⌘V, go with the question. The bot list is the
 * box's own (macOS shows no pop-up menus in this kind of window), with each bot's picture.
 *
 * The mic records a question instead: the hub's Whisper turns it into text in the field (stop) or sends it at once
 * (the arrow). Esc throws a recording away, and so does putting the box away.
 *
 * It is a slim bar, like Spotlight: one row, and the window grows with the question, the files and the bot list
 * (quick_ask_fit keeps its bottom edge where it is, so it grows upward).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { ArrowUp, ChevronDown, FileText, Mic, Square, X } from 'lucide-react'
import { isWindowsDesktop, transcribeAudio } from '../lib/hub'
import { addFiles, fileName, joinSpoken, pickBot, type QuickBot } from '../lib/quickAsk'
import { useVoiceRecording } from '../lib/voiceRecording'

interface QuickBots { bots: QuickBot[]; last: string | null; text: string }

/** The question field grows to this many pixels, then scrolls. */
const MAX_FIELD_HEIGHT = 220
/** Bars in the recording level meter. */
const METER_BARS = 18

/** The second key that also opens the chat: ⌘ on a Mac, Ctrl on Windows. */
const WINDOWS = isWindowsDesktop()
const withChatKey = (e: { metaKey: boolean; ctrlKey: boolean }) => (WINDOWS ? e.ctrlKey : e.metaKey)
const CHAT_KEYS = WINDOWS ? 'Ctrl+Enter' : '⌘Return'
const SEND_KEY = WINDOWS ? 'Enter' : 'Return'

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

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
  const fitNow = useRef(() => {})
  const typed = useRef(text)
  typed.current = text

  // Speech becomes text in the field; the arrow sends it straight away.
  const voice = useVoiceRecording(profile, async (audio, sendNow) => {
    const { text: said } = await transcribeAudio(audio)
    if (!said.trim()) {
      setError("Didn't catch that. Try again, a little closer to the mic.")
      return
    }
    const next = joinSpoken(typed.current, said)
    setText(next)
    setError('')
    if (sendNow) await send(false, next)
    else window.setTimeout(() => field.current?.focus(), 0)
  }, (message) => setError(message.replace(/^Error: /, '')))
  const listening = voice.status === 'recording' || voice.status === 'transcribing'
  const stopVoice = useRef(voice.finish)
  stopVoice.current = voice.finish

  // Putting the box away (Esc, the shortcut) throws a recording away: the mic never stays on unseen.
  useEffect(() => {
    const off = listen('quick-ask-hidden', () => void stopVoice.current('cancel'))
    return () => { void off.then((unlisten) => unlisten()) }
  }, [])

  // While recording the field is gone, so the keys are read from the whole window.
  useEffect(() => {
    if (voice.status !== 'recording') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); void stopVoice.current('cancel') }
      else if (e.key === 'Enter') { e.preventDefault(); void stopVoice.current(withChatKey(e) ? 'stop' : 'send') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [voice.status])

  // The window follows the box's height.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => void invoke('quick_ask_fit', { height: Math.ceil(el.getBoundingClientRect().height) }).catch(() => undefined)
    fitNow.current = fit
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
    void stopVoice.current('cancel')
    const got = await invoke<QuickBots>('quick_ask_bots').catch(() => ({ bots: [], last: null, text: '' }))
    setText(got.text)
    setFiles([])
    setBots(got.bots)
    // Each opening offers the default bot from Settings, else the one asked last.
    setProfile(pickBot(got.bots, '', got.last))
    // The shell opens the window at its slim height; fit it to the bar again in case the bar differs.
    window.setTimeout(() => { field.current?.focus(); fitNow.current() }, 0)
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

  const send = async (openChat: boolean, words = text) => {
    if (busy || (!words.trim() && !files.length) || !profile) return
    setBusy(true)
    try {
      await invoke('quick_ask_send', { profile, text: words, files, openChat })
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
    if (listening) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (picking) setPicking(false)
      else void invoke('quick_ask_hide')
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !picking) {
      e.preventDefault()
      void send(withChatKey(e))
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
        {listening ? (
          <div className="quick-ask-voice" role="status">
            <span className="quick-ask-voice-label">
              {voice.status === 'recording' ? `Listening… ${clock(voice.seconds)}` : 'Writing it down…'}
            </span>
            <span className="quick-ask-meter" aria-hidden="true">
              {Array.from({ length: METER_BARS }, (_, i) => (
                <i key={i} style={{ transform: `scaleY(${0.2 + voice.level * (0.4 + ((i * 7) % 11) / 14)})` }} />
              ))}
            </span>
            <button className="quick-ask-icon" onClick={() => void voice.finish('stop')} disabled={voice.status !== 'recording'}
              aria-label="Stop and edit the text" title={`Stop and put the words in the box to edit (${CHAT_KEYS})`}>
              {voice.status === 'transcribing' ? <span className="spinner sm" /> : <Square size={12} fill="currentColor" />}
            </button>
          </div>
        ) : (
          <textarea ref={field} className="quick-ask-field" value={text} rows={1} autoFocus disabled={busy}
            placeholder={bot ? `Ask ${bot.name}…` : 'Ask…'} aria-label="Your question"
            onChange={(e) => setText(e.target.value)} onPaste={(e) => void onPaste(e)} onFocus={() => setPicking(false)} />
        )}
        {!listening && (
          <button className="quick-ask-icon" onClick={() => void voice.start()} disabled={busy || voice.status === 'starting'}
            aria-label="Speak your question" title="Speak your question">
            {voice.status === 'starting' ? <span className="spinner sm" /> : <Mic size={17} />}
          </button>
        )}
        <button className="quick-ask-send"
          onClick={() => void (listening ? voice.finish('send') : send(false))}
          disabled={listening ? voice.status !== 'recording' : !canSend} aria-label="Send"
          title={listening ? `Send what you said (${SEND_KEY})` : `Send (${SEND_KEY}) · ${CHAT_KEYS} also opens the chat`}>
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
      {voice.status === 'recording' && <div className="quick-ask-tip">{SEND_KEY} sends · {CHAT_KEYS} puts the words in the box · Esc throws it away</div>}
      {dropping && <div className="quick-ask-drop"><span>Drop to send to {bot?.name ?? 'the bot'}</span></div>}
    </div>
  )
}
