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
 * - The router (Sauron, KHA-129) picks the bot and model, as on the home screen: no bot picker. While you type, the
 *   box asks it who would take the words (lib/boxShared.ts, local and free) and shows that bot beside Sauron; when
 *   two bots fit, both, with Tab to switch. Click the bot (or Tab, or ⌘1-9) to give it to another one; "@name" too.
 *   Return sends and the box goes away at once: the main window sends it in one hub step (lib/boxRoute.ts), into a
 *   thread of its own that keeps the hand-off line. A team question ("who handles visas?") is answered in the box.
 * - A bot that is working (a turn running, whoever started it) has a busy dot and a turning ring on its picture.
 *
 * It is a slim bar that grows upward (quick_ask_fit keeps its bottom edge where it is).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { ArrowUp, Camera, Mic } from 'lucide-react'
import { isWindowsDesktop, transcribeAudio } from '../lib/hub'
import {
  addFiles, botByNumber, joinSpoken, matchBots, mentionQuery, withCopied, withMention, withSelection, type QuickBot,
} from '../lib/quickAsk'
import type { BoxAnswer } from '../lib/boxAnswer'
import { ROUTER_NAME_KEY, isFallback, previewRoute, type BoxPick, type BoxRoute, type Preview } from '../lib/boxShared'
import { Sauron } from './Sauron'
import { useVoiceRecording } from '../lib/voiceRecording'
import {
  AnswerPanel, BotList, CopiedChip, FileChips, RouteChip, SelectedChip, SelectionHint, TeamAnswer, VoiceStrip, type Copied,
} from './QuickAskParts'

interface QuickBots {
  bots: QuickBot[]; last: string | null; text: string; answerInBox?: boolean
  selected?: string | null; selectionAccess?: boolean
}

/** The Accessibility line was closed with ×: it stays away. */
const HINT_HIDDEN_KEY = 'quickAsk.selectionHintHidden'

const routerNameNow = () => localStorage.getItem(ROUTER_NAME_KEY) || 'Sauron'
/** The router is asked once typing pauses this long (Laya answers in well under a second, free). */
const PREVIEW_PAUSE_MS = 300
/** On Return before the router has seen the last words: wait this long for its pick, then let the hub route. */
const SEND_PREVIEW_WAIT_MS = 3000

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
  const [routerName, setRouterName] = useState(routerNameNow)
  const [route, setRoute] = useState<BoxRoute | null>(null)
  /** Who the router would give the words to, and the words it was asked about. */
  const [preview, setPreview] = useState<{ text: string; got: Preview } | null>(null)
  /** A bot Owner picked in the box (click, Tab, ⌘1-9): wins over the preview until the box is cleared. */
  const [override, setOverride] = useState<string | null>(null)
  /** When two bots fit: which of the two is picked. */
  const [pickIndex, setPickIndex] = useState(0)
  const [listOpen, setListOpen] = useState(false)
  const [teamAnswer, setTeamAnswer] = useState<{ question: string; answer: string } | null>(null)
  /** The bot the last question went to, for the answer panel's name until the thread is known. */
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [files, setFiles] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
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
  const voice = useVoiceRecording('', async (audio, sendNow) => {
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
    setAnswer(null)
    setRoute(null)
    setPreview(null)
    setOverride(null)
    setListOpen(false)
    setTeamAnswer(null)
    setRouterName(routerNameNow())
    void stopVoice.current('cancel')
    const got = await invoke<QuickBots>('quick_ask_bots').catch((): QuickBots => ({ bots: [], last: null, text: '', answerInBox: false }))
    setText(got.text)
    setFiles([])
    setSelected(got.selected?.trim() ? got.selected : null)
    setSelectionAccess(got.selectionAccess !== false)
    setBots(got.bots)
    setAnswerInBox(Boolean(got.answerInBox))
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

  // After a send whose answer shows here: the thread it went to (lib/boxRoute.ts), so the answer panel can follow it.
  useShellEvent<BoxRoute>('quick-ask-routed', (next) => {
    setRoute(next)
    setRouterName(next.router || routerNameNow())
    setAnswer({ profile: next.chatKey, text: '', done: false, needsChat: false })
  })
  useShellEvent<{ router: string; answer: string }>('quick-ask-team-answer', (next) => setTeamAnswer({ question: '', answer: next.answer }))

  // While Owner types, ask the router who would take it. The bot shown stays put while you type and only changes when
  // the router's answer for newer words names another one: a slow topic check (its fallback to the main bot) or a
  // failed ask never replaces a real pick. Only the newest answer counts; older requests are dropped.
  const asked = useRef('')
  const shownPreview = useRef(preview)
  shownPreview.current = preview
  const keep = (words: string, got: Preview) => {
    if (asked.current !== words) return
    const now = shownPreview.current
    const sameTwo = now?.got.options?.map((o) => o.bot).join() === got.options?.map((o) => o.bot).join()
    setPreview(now && isFallback(got) && !isFallback(now.got) ? { ...now, text: words } : { text: words, got })
    if (!sameTwo) setPickIndex(0)
    if (got.router) setRouterName(got.router)
  }
  useEffect(() => {
    const words = text.trim()
    if (words.length < 2 || mentionQuery(text) !== null) { asked.current = ''; if (!words) setPreview(null); return }
    const stop = new AbortController()
    const timer = window.setTimeout(() => {
      asked.current = words
      previewRoute(words, stop.signal).then((got) => keep(words, got)).catch(() => {})
    }, PREVIEW_PAUSE_MS)
    return () => { window.clearTimeout(timer); stop.abort() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])
  useEffect(() => { if (!text.trim()) setOverride(null) }, [text])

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

  /** The router's last answer, kept on screen while you type; `fresh` only when it was for the words as they are now. */
  const seen = preview?.got ?? null
  const fresh = preview && preview.text === text.trim() ? preview.got : null
  const pickOf = (p: Preview | null, index = pickIndex) =>
    (p?.kind === 'bot' ? p.bot : p?.kind === 'ask' ? p.options?.[index]?.bot : undefined) ?? null
  /** The bot the box shows (and sends to): Owner's pick, else the router's. */
  const shown = override ?? pickOf(seen)

  const send = async (openChat: boolean, words = text) => {
    const question = withSelection(words, selected)
    if (busy || (!question.trim() && !files.length)) return
    setBusy(true)
    try {
      // The bot that takes it is the one on screen. When the router hasn't seen the last words yet, ask it now
      // (well under a second, at most SEND_PREVIEW_WAIT_MS), so what you saw is what happens.
      let got = fresh
      const said = words.trim()
      if (!override && !got && said) {
        asked.current = said
        const stop = new AbortController()
        const timer = window.setTimeout(() => stop.abort(), SEND_PREVIEW_WAIT_MS)
        got = await previewRoute(said, stop.signal).catch(() => null)
        window.clearTimeout(timer)
        if (got && isFallback(got)) got = null
      }
      // A team question the router answered: shown here, no bot woken.
      if (!override && got?.kind === 'answer' && !files.length && !selected) {
        setTeamAnswer({ question: said, answer: got.answer ?? '' })
        setText('')
        setPreview(null)
        return
      }
      const bot = override ?? pickOf(got)
      const pick: BoxPick | null = override ? { from: 'you' } : bot && got ? { from: 'router', reason: got.reason, tier: got.tier } : null
      setRoute(null)
      setAnswer(null)
      setTeamAnswer(null)
      setSentTo(bot)
      // With no bot known the hub routes it itself ("@name" included).
      await invoke('quick_ask_send', { profile: '', text: question, files, openChat, route: true, bot, pick })
      if (answerInBox && !openChat) setAnswer({ profile: '', text: '', done: false, needsChat: false })
      setText('')
      setFiles([])
      setSelected(null)
      setError('')
      setCopied(null)
      setOverride(null)
      setPreview(null)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
      focusField()
    }
  }

  /** Give it to another bot than the router's pick. */
  const giveTo = (profile: string) => {
    setOverride(profile)
    setListOpen(false)
    focusField()
  }

  /** "@" plus a name picked from the list (or ⌘1-9): the name goes in front of the question. */
  const choose = (next: string) => {
    const bot = bots.find((b) => b.profile === next)
    if (bot) setText((now) => withMention(mentionQuery(now) !== null ? '' : now, bot.name))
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
      giveTo(number)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (listOpen) setListOpen(false)
      else if (mentioned !== null) setText('')
      else void invoke('quick_ask_hide')
    } else if ((e.key === 'Enter' || e.key === 'Tab') && mentionList.length && !e.nativeEvent.isComposing) {
      e.preventDefault()
      choose(mentionList[0].profile)
    } else if (e.key === 'Tab' && !e.shiftKey && text.trim()) {
      // Two bots fit: Tab switches between them. Otherwise Tab opens the bots to give it to.
      e.preventDefault()
      if (!override && seen?.kind === 'ask' && (seen.options?.length ?? 0) > 1) setPickIndex((i) => (i + 1) % (seen.options?.length ?? 1))
      else setListOpen((open) => !open)
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send(withChatKey(e))
    }
  }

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
  const answerBot = bots.find((b) => b.profile === (answer && route?.chatKey === answer.profile ? route.bot : sentTo)) ?? undefined
  const shownBot = shown ? bots.find((b) => b.profile === shown) : undefined
  return (
    <div className={`quick-ask${dropping ? ' dropping' : ''}`} ref={box} onKeyDown={onKey}>
      {teamAnswer && <TeamAnswer routerName={routerName} answer={teamAnswer.answer} onClose={() => setTeamAnswer(null)} />}
      {answer && (
        <AnswerPanel answer={answer} bot={answerBot}
          onOpenChat={() => answer.profile && void invoke('quick_ask_open_chat', { profile: answer.profile })} />
      )}
      <div className="quick-ask-row" data-tauri-drag-region>
        <span className="quick-ask-router" title={`${routerName} picks the bot and model. Click the bot, press Tab or type @name to pick another.`}>
          <Sauron size={18} label={routerName} />
        </span>
        <RouteChip bot={shownBot} preview={override ? null : seen} picked={override !== null} pickIndex={pickIndex}
          bots={bots} onPickIndex={(i) => { setPickIndex(i); focusField() }} onOpen={() => setListOpen((open) => !open)} />
        {listening ? (
          <VoiceStrip status={voice.status} seconds={voice.seconds} level={voice.level} stopKeys={CHAT_KEYS}
            onStop={() => void voice.finish('stop')} />
        ) : (
          <textarea ref={field} className="quick-ask-field" value={text} rows={1} autoFocus disabled={busy}
            placeholder={`Give ${routerName} a task, or @name a bot`} aria-label={`Give ${routerName} a task`}
            onChange={(e) => setText(e.target.value)} onPaste={(e) => void onPaste(e)} />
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
        <BotList bots={mentionList} chosen="" hint="Tab" onChoose={choose} />
      )}
      {listOpen && mentioned === null && <BotList bots={bots} chosen={shown ?? ''} onChoose={giveTo} />}
      {selected && <SelectedChip text={selected} onRemove={() => { setSelected(null); focusField() }} />}
      {showCopied && copied && !listening && <CopiedChip copied={copied} onUse={addCopied} onDismiss={dismissCopied} />}
      {!selectionAccess && !hintHidden && !listening && (
        <SelectionHint onAllow={() => void invoke('quick_ask_allow_selection')} onHide={hideHint} />
      )}
      {files.length > 0 && <FileChips files={files} onRemove={(path) => setFiles((now) => now.filter((p) => p !== path))} />}
      {error && <div className="quick-ask-error" role="alert">{error}</div>}
      {voice.status === 'recording' && <div className="quick-ask-tip">{SEND_KEY} sends · {CHAT_KEYS} puts the words in the box · Esc throws it away</div>}
      {dropping && <div className="quick-ask-drop"><span>Drop to give it to {shownBot?.name ?? routerName}</span></div>}
    </div>
  )
}
