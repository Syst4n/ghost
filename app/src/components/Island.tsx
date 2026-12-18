/**
 * The island (Mac, KHA-71): a black pill around the notch that shows when a bot waits for Owner (island.rs).
 * Closed, it shows the bot on the left of the notch and a chip on the right. Hovering or clicking opens it to the
 * ask: a question is answered with a pick or a typed answer, a permission or a held action with its buttons.
 * "Later" puts it away until something new waits; "Open in Ghost Bot" opens the chat the ask is in.
 * When nothing waits it shows who is working (KHA-103): a green ring, opening to each bot's live line and plan.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { ArrowUp, CircleHelp, ShieldCheck } from 'lucide-react'
import { islandChip, islandHeading, islandWorkChip, islandWorkSteps, type IslandItem, type IslandWork } from '../lib/island'
import { replyToQuestions } from '../lib/tasks'
import type { WorkMode } from '../lib/workMode'
import type { Bot } from '../types'
import { AnimatedAvatar } from './WorkGlyph'

/** The bot on the island, acting out what it is doing (KHA-120); a photo bot shows its photo. */
function IslandBot({ of, size }: { of: Pick<IslandItem, 'picture' | 'look' | 'mode' | 'name'>; size: number }) {
  if (!of.look || of.look.avatar) return <img src={of.picture} alt="" />
  const bot = { name: of.name, color: of.look.color, shape: of.look.shape, avatar: null } as Pick<Bot, 'color' | 'shape' | 'avatar' | 'name'>
  return <span className="island-bot"><AnimatedAvatar bot={bot} size={size} mode={(of.mode as WorkMode | undefined) ?? null} rest /></span>
}

/** The open island's width; the shell keeps it centred on the notch. */
const OPEN_WIDTH = 560
/** Leaving the open island closes it after this long, unless an answer is being typed. */
const CLOSE_DELAY_MS = 400

function Choices({ item, onPick }: { item: IslandItem; onPick: (key: string) => void }) {
  if (!item.choices.length) return null
  return (
    <div className={`island-choices ${item.kind}`}>
      {item.choices.map((c) => (
        <button key={c.key} type="button" className={`island-choice${c.key === 'deny' ? ' deny' : ''}${c.note ? ' with-note' : ''}`} onClick={() => onPick(c.key)}>
          {c.note ? <><span>{c.label}</span><small>{c.note}</small></> : c.label}
        </button>
      ))}
    </div>
  )
}

/** Questions the bot wrote in its answer, one at a time with "2/4" (KHA-88): the choices it offered and a box. */
function Written({ item, onSend }: { item: IslandItem; onSend: (reply: string) => void }) {
  const questions = item.questions ?? []
  const [answers, setAnswers] = useState<string[]>([])
  const [index, setIndex] = useState(0)
  const setAnswerAt = (i: number, value: string) => setAnswers((list) => questions.map((_, j) => (j === i ? value : list[j] ?? '')))
  const reply = replyToQuestions(questions, answers)
  const i = Math.min(index, Math.max(questions.length - 1, 0))
  const q = questions[i]
  const last = i >= questions.length - 1
  if (!q) return null
  return (
    <form className="island-written" onSubmit={(e) => { e.preventDefault(); if (!last) setIndex(i + 1); else if (reply) onSend(reply) }}>
      <div className="island-question" key={q.text}>
        {questions.length > 1 && <div className="island-step">{i + 1}/{questions.length}</div>}
        <div className="island-question-text">{q.text}</div>
        {q.choices.length > 0 && (
          <div className="island-choices">
            {q.choices.map((c) => (
              <button key={c} type="button" className={`island-choice${answers[i] === c ? ' picked' : ''}`}
                onClick={() => setAnswerAt(i, answers[i] === c ? '' : c)}>{c}</button>
            ))}
          </div>
        )}
        <div className="island-answer">
          <input autoFocus value={answers[i] ?? ''} onChange={(e) => setAnswerAt(i, e.target.value)} placeholder="Type an answer" />
        </div>
      </div>
      <div className="island-written-foot">
        {i > 0 && <button type="button" className="island-back" onClick={() => setIndex(i - 1)}>Back</button>}
        <button type="submit" className="island-send" disabled={last && !reply}>{last ? 'Send answers' : 'Next'}</button>
      </div>
    </form>
  )
}

/** The bots at work, open: each one's live line and plan; a click opens its chat or thread. */
function Working({ work, onOpen }: { work: IslandWork[]; onOpen: (w: IslandWork) => void }) {
  return (
    <div className="island-working-list">
      {work.map((w) => {
        const steps = islandWorkSteps(w)
        return (
          <button key={w.chatKey} type="button" className="island-work" onClick={() => onOpen(w)}>
            <IslandBot of={w} size={30} />
            <span className="island-work-text">
              <span className="island-work-name">{w.name}{steps && <small>{steps}</small>}</span>
              <span className="island-work-line">{w.line}</span>
              {w.total ? <span className="island-work-bar"><span style={{ width: `${Math.round(((w.done ?? 0) / w.total) * 100)}%` }} /></span> : null}
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function Island() {
  const [items, setItems] = useState<IslandItem[]>([])
  const [working, setWorking] = useState<IslandWork[]>([])
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const closeTimer = useRef(0)

  useEffect(() => {
    void invoke<IslandItem[]>('island_items').then(setItems).catch(() => {})
    void invoke<IslandWork[]>('island_working').then(setWorking).catch(() => {})
    const off = listen<IslandItem[]>('island-items', (e) => setItems(e.payload))
    const offWork = listen<IslandWork[]>('island-working', (e) => setWorking(e.payload))
    return () => { void off.then((unlisten) => unlisten()); void offWork.then((unlisten) => unlisten()) }
  }, [])

  const item = items[Math.min(at, items.length - 1)]
  useEffect(() => { setError(''); setText('') }, [item?.id])
  const showsWork = !item && working.length > 0
  useEffect(() => { if (!items.length && !working.length) setOpen(false) }, [items.length, working.length])
  // The shell watches the pointer (island.rs): a window in the background gets no mouse-over events of its own.
  const hover = useRef<(over: boolean) => void>(() => {})
  useEffect(() => {
    const off = listen<boolean>('island-hover', (e) => hover.current(e.payload))
    return () => { void off.then((unlisten) => unlisten()) }
  }, [])

  // The window follows the page: a slim pill closed, the card's size open.
  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const fit = () => void invoke('island_fit', { width: open ? OPEN_WIDTH : 0, height: open ? el.scrollHeight : 0 }).catch(() => {})
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(el)
    return () => watch.disconnect()
  }, [open, item?.id, showsWork, working.length])

  if (!item && !showsWork) return null

  const show = () => { window.clearTimeout(closeTimer.current); setOpen(true) }
  // Leaving closes it after a moment, unless an answer is half typed.
  const hideSoon = () => {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => {
      const typed = [...(root.current?.querySelectorAll('input') ?? [])].some((input) => input.value.trim())
      if (!typed) setOpen(false)
    }, CLOSE_DELAY_MS)
  }
  hover.current = (over) => {
    if (!over) hideSoon()
    else if (!open) show()
    else window.clearTimeout(closeTimer.current)
  }
  const later = () => { setOpen(false); setAt(0); void invoke('island_later').catch(() => {}) }
  const openChat = (profile: string, chatKey: string) => { setOpen(false); void invoke('island_open', { profile, chatKey }).catch(() => {}) }

  if (!item) {
    const first = working[0]
    return (
      <div ref={root} className={`island${open ? ' open' : ''}`} onMouseEnter={show} onMouseLeave={hideSoon}>
        {!open ? (
          <button type="button" className="island-pill" onClick={show} aria-label={`${first.name} is working: open`}>
            <span className="island-who">
              <IslandBot of={first} size={18} />
              <span>{first.name}</span>
            </span>
            <span className="island-chip working"><span className="island-ring" aria-hidden="true" />{islandWorkChip(working)}</span>
          </button>
        ) : (
          <div className="island-card" role="dialog" aria-label="Bots at work">
            <Working work={working} onOpen={(w) => openChat(w.profile, w.chatKey)} />
            <div className="island-foot">
              <button type="button" className="island-later" onClick={later}>Later</button>
              <button type="button" className="island-open-app" onClick={() => openChat(first.profile, first.chatKey)}>Open in Ghost Bot</button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const send = (value: string) => {
    if (!value.trim()) return
    void invoke('island_answer', { answer: { id: item.id, kind: item.kind, chatKey: item.chatKey, value: value.trim() } })
      .then(() => { setText(''); setOpen(false); setAt(0) })
      .catch((e) => setError(String(e)))
  }
  const openApp = () => openChat(item.profile, item.chatKey)
  const Icon = item.kind === 'question' ? CircleHelp : ShieldCheck

  return (
    <div ref={root} className={`island${open ? ' open' : ''}`} onMouseEnter={show} onMouseLeave={hideSoon}>
      {!open ? (
        <button type="button" className="island-pill" onClick={show} aria-label={`${islandHeading(item)}: open`}>
          <span className="island-who">
            <IslandBot of={item} size={18} />
            <span>{item.name}</span>
          </span>
          <span className={`island-chip ${item.kind}`}><Icon size={12} aria-hidden="true" />{islandChip(items)}</span>
        </button>
      ) : (
        <div className="island-card" role="dialog" aria-label={islandHeading(item)}>
          <div className="island-ask">
            <IslandBot of={item} size={30} />
            <div>
              <div className="island-heading">
                {islandHeading(item)}
                {items.length > 1 && (
                  <button type="button" className="island-next" onClick={() => setAt((at + 1) % items.length)}>
                    {Math.min(at, items.length - 1) + 1} of {items.length}
                  </button>
                )}
              </div>
              {!item.questions?.length && (
                <div className="island-title">{item.kind === 'action' ? `${item.name} ${item.title}` : item.title}</div>
              )}
              {item.detail && item.detail !== item.title && <pre className="island-detail">{item.detail}</pre>}
            </div>
          </div>
          <Choices item={item} onPick={send} />
          {item.questions?.length ? (
            <Written key={item.id} item={item} onSend={send} />
          ) : item.kind === 'question' && (
            <form className="island-answer" onSubmit={(e) => { e.preventDefault(); send(text) }}>
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type an answer"
                onKeyDown={(e) => { if (e.key === 'Escape') { setText(''); setOpen(false) } }} />
              <button type="submit" disabled={!text.trim()} aria-label="Send the answer"><ArrowUp size={14} /></button>
            </form>
          )}
          {error && <div className="island-error">{error}</div>}
          <div className="island-foot">
            <button type="button" className="island-later" onClick={later}>Later</button>
            <button type="button" className="island-open-app" onClick={openApp}>Open in Ghost Bot</button>
          </div>
        </div>
      )}
    </div>
  )
}
