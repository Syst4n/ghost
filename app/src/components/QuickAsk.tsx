/**
 * Ask from anywhere (Mac and Windows): the small floating box the Ask shortcut opens over any app
 * (app/src-tauri/src/quick_ask.rs). It goes away when you click elsewhere, unless that click drags files to it.
 *
 * It has no hub connection of its own: Send (or Return) hands the question to the main window, which sends it like
 * a reply typed into a notification. The answer arrives as a notification, or, with Settings › Show answers in the
 * box, streams into the box (lib/boxAnswer.ts). ⌘Return (Ctrl+Enter on Windows) also opens that bot's chat.
 *
 * - Files dropped on the box, pictures pasted with ⌘V, and parts of the screen picked with the camera button
 *   (quick_ask_extras.rs) go with the question. Something copied in the last minute is offered as a chip.
 * - Text selected in the app in front when the shortcut is pressed goes with the question, quoted (Mac,
 *   selection_mac.rs; needs Accessibility, which the box offers to ask for).
 * - The mic records a question instead; holding the shortcut does too, and letting go sends it.
 * - "@name" at the start, or ⌘1-9 (Ctrl+1-9), picks the bot.
 * - A bot that is working (a turn running, whoever started it) has a busy dot and a turning ring on its picture.
 *
 * It is a slim bar that grows upward (quick_ask_fit keeps its bottom edge where it is).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { ArrowUp, Camera, ChevronDown, Mic } from 'lucide-react'
import { isWindowsDesktop, transcribeAudio } from '../lib/hub'
import {
  addFiles, botByNumber, joinSpoken, leadingMention, matchBots, mentionQuery, pickBot, withCopied, withSelection, type QuickBot,
} from '../lib/quickAsk'
import type { BoxAnswer } from '../lib/boxAnswer'
import { useVoiceRecording } from '../lib/voiceRecording'
import {
  AnswerPanel, BotList, BotPicture, CopiedChip, FileChips, SelectedChip, SelectionHint, VoiceStrip, type Copied,
} from './QuickAskParts'

interface QuickBots {
  bots: QuickBot[]; last: string | null; text: string; answerInBox?: boolean
  selected?: string | null; selectionAccess?: boolean
}

/** The Accessibility line was closed with ×: it stays away. */
const HINT_HIDDEN_KEY = 'quickAsk.selectionHintHidden'

/** The question field grows to this many pixels, then scrolls. */
const MAX_FIELD_HEIGHT = 220

/** The second key that also opens the chat: ⌘ on a Mac, Ctrl on Windows. */
const WINDOWS = isWindowsDesktop()
const withChatKey = (e: { metaKey: boolean; ctrlKey: boolean }) => (WINDOWS ? e.ctrlKey : e.metaKey)
const CHAT_KEYS = WINDOWS ? 'Ctrl+Enter' : '⌘Return'
const SEND_KEY = WINDOWS ? 'Enter' : 'Return'

/** Run `handler` for a shell event while the box is up. */
function useShellEvent<T>(name: string, handler: (payload: T) => void) {
  const latest = useRef(handler)
  latest.current = handler
  useEffect(() => {
    const off = listen<T>(name, (e) => latest.current(e.payload))
    return () => { void off.then((unlisten) => unlisten()) }
  }, [name])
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
  const [copied, setCopied] = useState<Copied | null>(null)
  const [answerInBox, setAnswerInBox] = useState(false)
  const [answer, setAnswer] = useState<BoxAnswer | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [selectionAccess, setSelectionAccess] = useState(true)
  const [hintHidden, setHintHidden] = useState(() => localStorage.getItem(HINT_HIDDEN_KEY) === '1')
  const field = useRef<HTMLTextAreaElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const fitNow = useRef(() => {})
  const usedCopy = useRef<number | null>(null)
  const sendAfterStart = useRef(false)
  const typed = useRef(text)
  typed.current = text
  const focusField = () => window.setTimeout(() => field.current?.focus(), 0)

  // Speech becomes text in the field; the arrow (or letting go of a held shortcut) sends it straight away.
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
    else focusField()
  }, (message) => setError(message.replace(/^Error: /, '')))
  const listening = voice.status === 'recording' || voice.status === 'transcribing'
  const stopVoice = useRef(voice.finish)
  stopVoice.current = voice.finish

  // Putting the box away (Esc, the shortcut) throws a recording away: the mic never stays on unseen.
  useShellEvent('quick-ask-hidden', () => void stopVoice.current('cancel'))

  // Hold to talk: the shell says when the shortcut has been held, and when it is let go.
  useShellEvent<string>('quick-ask-hold', (phase) => {
    if (phase === 'start') {
      sendAfterStart.current = false
      void voice.start()
    } else if (voice.status === 'recording') {
      void voice.finish('send')
    } else {
      sendAfterStart.current = true
    }
  })
  useEffect(() => {
    if (voice.status === 'recording' && sendAfterStart.current) {
      sendAfterStart.current = false
      void voice.finish('send')
    }
    if (voice.status === 'idle') sendAfterStart.current = false
  }, [voice.status])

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

  // After sending, the field is disabled until the send is done; give it the keyboard back once it isn't (a focus
  // asked for while it was still disabled was lost, and Esc then did nothing).
  useEffect(() => { if (!busy) field.current?.focus() }, [busy])

  // Esc closes the box even when nothing in it has the keyboard (after an answer came in, say). While recording,
  // Esc only throws the recording away (the listener below).
  const recordingNow = useRef(false)
  recordingNow.current = listening
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || recordingNow.current || box.current?.contains(e.target as Node)) return
      e.preventDefault()
      void invoke('quick_ask_hide')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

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

  // Each opening: the bots, text another app sent (Services › Ask Ghost Bot), and anything copied just now.
  const refresh = useCallback(async () => {
    setError('')
    setPicking(false)
    setAnswer(null)
    void stopVoice.current('cancel')
    const got = await invoke<QuickBots>('quick_ask_bots').catch((): QuickBots => ({ bots: [], last: null, text: '', answerInBox: false }))
    setText(got.text)
    setFiles([])
    setSelected(got.selected?.trim() ? got.selected : null)
    setSelectionAccess(got.selectionAccess !== false)
    setBots(got.bots)
    setAnswerInBox(Boolean(got.answerInBox))
    // Each opening offers the default bot from Settings, else the one asked last.
    setProfile(pickBot(got.bots, '', got.last))
    const recent = await invoke<Copied | null>('quick_ask_copied').catch(() => null)
    setCopied(recent && recent.id !== usedCopy.current ? recent : null)
    // The shell opens the window at its slim height; fit it to the bar again in case the bar differs.
    window.setTimeout(() => { field.current?.focus(); fitNow.current() }, 0)
  }, [])

  useEffect(() => { void refresh() }, [refresh])
  useShellEvent('quick-ask-open', () => void refresh())

  // Files dropped on the box arrive from the shell with their paths (the window's native drop).
  useShellEvent<{ paths: string[] }>('tauri://drag-drop', (drop) => { setDropping(false); setFiles((now) => addFiles(now, drop.paths)) })
  useShellEvent('tauri://drag-enter', () => setDropping(true))
  useShellEvent('tauri://drag-leave', () => setDropping(false))

  // The camera button's picture, and anything that went wrong with it.
  useShellEvent<string>('quick-ask-captured', (path) => { setFiles((now) => addFiles(now, [path])); focusField() })
  useShellEvent<string>('quick-ask-error', (why) => setError(why))

  // A bot starts or finishes a turn while the box is up: its busy dot follows.
  useShellEvent<QuickBot[]>('quick-ask-bots', (next) => { if (next.length) setBots(next) })

  // The answer, streaming in from the main window.
  useShellEvent<BoxAnswer>('quick-ask-answer', (next) => setAnswer((now) => (now && now.profile === next.profile ? next : now)))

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
    // "@name question": that bot gets it.
    const mention = leadingMention(words, bots)
    const to = mention?.profile ?? profile
    const question = withSelection(mention?.rest ?? words, selected)
    if (busy || (!question.trim() && !files.length) || !to) return
    setBusy(true)
    try {
      await invoke('quick_ask_send', { profile: to, text: question, files, openChat })
      setProfile(to)
      setText('')
      setFiles([])
      setSelected(null)
      setError('')
      setCopied(null)
      if (answerInBox && !openChat) setAnswer({ profile: to, text: '', done: false, needsChat: false })
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
      focusField()
    }
  }

  const choose = (next: string) => {
    setProfile(next)
    setPicking(false)
    if (mentionQuery(text) !== null) setText('')
    focusField()
  }

  const addCopied = () => {
    if (!copied) return
    if (copied.text) setText((now) => withCopied(now, copied.text ?? ''))
    if (copied.picture) setFiles((now) => addFiles(now, [copied.picture ?? '']))
    usedCopy.current = copied.id
    setCopied(null)
    focusField()
  }
  const dismissCopied = () => {
    usedCopy.current = copied?.id ?? null
    setCopied(null)
    focusField()
  }

  const mentioned = mentionQuery(text)
  const mentionList = mentioned === null ? [] : matchBots(bots, mentioned)

  const onKey = (e: React.KeyboardEvent) => {
    if (listening) return
    const number = withChatKey(e) ? botByNumber(bots, e.key) : null
    if (number) {
      e.preventDefault()
      choose(number)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (picking) setPicking(false)
      else if (mentioned !== null) setText('')
      else void invoke('quick_ask_hide')
    } else if ((e.key === 'Enter' || e.key === 'Tab') && mentionList.length && !e.nativeEvent.isComposing) {
      e.preventDefault()
      choose(mentionList[0].profile)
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
  const canSend = !busy && (Boolean(text.trim()) || files.length > 0 || Boolean(selected)) && mentioned === null
  const showCopied = copied && !(selected && copied.text?.trim() === selected.trim())
  const hideHint = () => { localStorage.setItem(HINT_HIDDEN_KEY, '1'); setHintHidden(true) }
  const answerBot = answer ? bots.find((b) => b.profile === answer.profile) : undefined
  return (
    <div className={`quick-ask${dropping ? ' dropping' : ''}`} ref={box} onKeyDown={onKey}>
      {answer && (
        <AnswerPanel answer={answer} bot={answerBot}
          onOpenChat={() => void invoke('quick_ask_open_chat', { profile: answer.profile })} />
      )}
      <div className="quick-ask-row" data-tauri-drag-region>
        <button className="quick-ask-bot" onClick={() => setPicking((open) => !open)} aria-haspopup="listbox"
          aria-expanded={picking} aria-label={`Bot to ask: ${bot?.name ?? 'none'}`}
          title={`Pick the bot to ask (or type @name, or ${WINDOWS ? 'Ctrl' : '⌘'}1-9)`}>
          <BotPicture bot={bot} size={26} />
          <span>{bot?.name ?? 'Pick a bot'}</span>
          <ChevronDown size={14} />
        </button>
        {listening ? (
          <VoiceStrip status={voice.status} seconds={voice.seconds} level={voice.level} stopKeys={CHAT_KEYS}
            onStop={() => void voice.finish('stop')} />
        ) : (
          <textarea ref={field} className="quick-ask-field" value={text} rows={1} autoFocus disabled={busy}
            placeholder={bot ? `Ask ${bot.name}…` : 'Ask…'} aria-label="Your question"
            onChange={(e) => setText(e.target.value)} onPaste={(e) => void onPaste(e)} onFocus={() => setPicking(false)} />
        )}
        {!listening && (
          <>
            <button className="quick-ask-icon" onClick={() => void invoke('quick_ask_capture').catch((e) => setError(String(e)))}
              disabled={busy} aria-label="Add part of the screen" title="Add part of the screen">
              <Camera size={17} />
            </button>
            <button className="quick-ask-icon" onClick={() => void voice.start()} disabled={busy || voice.status === 'starting'}
              aria-label="Speak your question" title="Speak your question (or hold the shortcut)">
              {voice.status === 'starting' ? <span className="spinner sm" /> : <Mic size={17} />}
            </button>
          </>
        )}
        <button className="quick-ask-send"
          onClick={() => void (listening ? voice.finish('send') : send(false))}
          disabled={listening ? voice.status !== 'recording' : !canSend} aria-label="Send"
          title={listening ? `Send what you said (${SEND_KEY})` : `Send (${SEND_KEY}) · ${CHAT_KEYS} also opens the chat`}>
          <ArrowUp size={16} />
        </button>
      </div>
      {mentioned !== null && mentionList.length > 0 && (
        <BotList bots={mentionList} chosen={profile} hint="Tab" onChoose={choose} />
      )}
      {picking && mentioned === null && <BotList bots={bots} chosen={profile} onChoose={choose} />}
      {selected && <SelectedChip text={selected} onRemove={() => { setSelected(null); focusField() }} />}
      {showCopied && copied && !listening && <CopiedChip copied={copied} onUse={addCopied} onDismiss={dismissCopied} />}
      {!selectionAccess && !hintHidden && !listening && (
        <SelectionHint onAllow={() => void invoke('quick_ask_allow_selection')} onHide={hideHint} />
      )}
      {files.length > 0 && <FileChips files={files} onRemove={(path) => setFiles((now) => now.filter((p) => p !== path))} />}
      {error && <div className="quick-ask-error" role="alert">{error}</div>}
      {voice.status === 'recording' && <div className="quick-ask-tip">{SEND_KEY} sends · {CHAT_KEYS} puts the words in the box · Esc throws it away</div>}
      {dropping && <div className="quick-ask-drop"><span>Drop to send to {bot?.name ?? 'the bot'}</span></div>}
    </div>
  )
}
