/**
 * The pieces of the Ask box (QuickAsk.tsx): bot pictures and the bot list, file chips, the copied-item chip, the
 * recording strip and the answer panel.
 */
import { useEffect, useRef } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Clipboard, Copy, FileText, MessageSquare, Square, TextQuote, X } from 'lucide-react'
import { fileName, type QuickBot } from '../lib/quickAsk'
import type { BoxAnswer } from '../lib/boxAnswer'
import { modelName, type Preview } from '../lib/boxShared'
import { Sauron } from './Sauron'

/** Bars in the recording level meter. */
const METER_BARS = 18
/** How much of a copied text the chip shows. */
const COPIED_PREVIEW = 48

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/** A bot's picture; while the bot is working, a ring turns around it and a dot pulses on its corner. */
export function BotPicture({ bot, size }: { bot: QuickBot | undefined; size: number }) {
  const picture = bot?.picture
    ? <img className="quick-ask-picture" src={bot.picture} width={size} height={size} alt="" draggable={false} />
    : <span className="quick-ask-picture blank" style={{ width: size, height: size }} />
  return (
    <span className={`quick-ask-avatar${bot?.working ? ' working' : ''}`} style={{ width: size, height: size }}
      title={bot?.working ? `${bot.name} is working` : undefined}>
      {picture}
      {bot?.working && <span className="quick-ask-busy" role="status" aria-label={`${bot.name} is working`} />}
    </span>
  )
}

/** The bots to pick from: all of them, or the ones an "@name" fits (the first is picked by Return or Tab). */
export function BotList({ bots, chosen, hint, onChoose }: {
  bots: QuickBot[]; chosen: string; hint?: string; onChoose: (profile: string) => void
}) {
  return (
    <div className="quick-ask-list" role="listbox" aria-label="Bots">
      {bots.map((b, i) => (
        <button key={b.profile} role="option" aria-selected={b.profile === chosen}
          className={`quick-ask-option${b.profile === chosen ? ' chosen' : ''}`} onClick={() => onChoose(b.profile)}>
          <BotPicture bot={b} size={26} />
          <span>{b.name}</span>
          {hint && i === 0 ? <kbd className="quick-ask-key">{hint}</kbd> : i < 9 && !hint ? <kbd className="quick-ask-key">{i + 1}</kbd> : null}
        </button>
      ))}
    </div>
  )
}

export function FileChips({ files, onRemove }: { files: string[]; onRemove: (path: string) => void }) {
  return (
    <div className="quick-ask-files">
      {files.map((path) => (
        <span key={path} className="quick-ask-file">
          <FileText size={13} />
          <span>{fileName(path)}</span>
          <button onClick={() => onRemove(path)} aria-label={`Remove ${fileName(path)}`}><X size={12} /></button>
        </span>
      ))}
    </div>
  )
}

export interface Copied { id: number; text?: string | null; picture?: string | null }

/** Something copied in the last minute: tap to add it to the question, × to leave it. */
export function CopiedChip({ copied, onUse, onDismiss }: { copied: Copied; onUse: () => void; onDismiss: () => void }) {
  const label = copied.text
    ? `“${copied.text.replace(/\s+/g, ' ').slice(0, COPIED_PREVIEW)}${copied.text.length > COPIED_PREVIEW ? '…' : ''}”`
    : 'the picture you copied'
  return (
    <div className="quick-ask-copied">
      <button className="quick-ask-copied-use" onClick={onUse} title="Add what you copied to the question">
        <Clipboard size={13} />
        <span>Add {label}</span>
      </button>
      <button className="quick-ask-copied-x" onClick={onDismiss} aria-label="Don't add what you copied"><X size={12} /></button>
    </div>
  )
}

/** The text that was selected when the shortcut opened the box: it goes with the question; × leaves it out. */
export function SelectedChip({ text, onRemove }: { text: string; onRemove: () => void }) {
  const flat = text.replace(/\s+/g, ' ')
  return (
    <div className="quick-ask-copied quick-ask-selected" title={text.slice(0, 600)}>
      <span className="quick-ask-selected-text">
        <TextQuote size={13} />
        <span>“{flat.slice(0, COPIED_PREVIEW)}{flat.length > COPIED_PREVIEW ? '…' : ''}”</span>
      </span>
      <button className="quick-ask-copied-x" onClick={onRemove} aria-label="Leave the selected text out"><X size={12} /></button>
    </div>
  )
}

/** Selected text can't be read yet: one line to ask macOS for Accessibility, or hide this for good. */
export function SelectionHint({ onAllow, onHide }: { onAllow: () => void; onHide: () => void }) {
  return (
    <div className="quick-ask-hint">
      <span>Ask about text you select: allow Ghost Bot in Accessibility.</span>
      <button onClick={onAllow}>Allow</button>
      <button className="quick-ask-copied-x" onClick={onHide} aria-label="Hide this"><X size={12} /></button>
    </div>
  )
}

/** Recording: takes the field's place in the row. */
export function VoiceStrip({ status, seconds, level, stopKeys, onStop }: {
  status: string; seconds: number; level: number; stopKeys: string; onStop: () => void
}) {
  return (
    <div className="quick-ask-voice" role="status">
      <span className="quick-ask-voice-label">{status === 'recording' ? `Listening… ${clock(seconds)}` : 'Writing it down…'}</span>
      <span className="quick-ask-meter" aria-hidden="true">
        {Array.from({ length: METER_BARS }, (_, i) => (
          <i key={i} style={{ transform: `scaleY(${0.2 + level * (0.4 + ((i * 7) % 11) / 14)})` }} />
        ))}
      </span>
      <button className="quick-ask-icon" onClick={onStop} disabled={status !== 'recording'}
        aria-label="Stop and edit the text" title={`Stop and put the words in the box to edit (${stopKeys})`}>
        {status === 'transcribing' ? <span className="spinner sm" /> : <Square size={12} fill="currentColor" />}
      </button>
    </div>
  )
}

/** The bot's answer, streaming in (Settings › Show answers in the box). */
export function AnswerPanel({ answer, bot, onOpenChat }: { answer: BoxAnswer; bot: QuickBot | undefined; onOpenChat: () => void }) {
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = body.current
    if (el) el.scrollTop = el.scrollHeight
  }, [answer.text])
  const state = answer.error ? 'Not answered' : answer.done ? '' : answer.text ? 'Answering…' : 'Thinking…'
  return (
    <section className="quick-ask-answer" aria-live="polite" aria-label={`${bot?.name ?? 'The bot'}'s answer`}>
      <header>
        <BotPicture bot={bot} size={20} />
        <span className="quick-ask-answer-name">{bot?.name ?? answer.profile}</span>
        {state && <span className="quick-ask-answer-state">{state}</span>}
        <span className="quick-ask-answer-actions">
          {answer.text && (
            <button className="quick-ask-text-btn" onClick={() => void navigator.clipboard.writeText(answer.text)} title="Copy the answer">
              <Copy size={13} />
            </button>
          )}
          <button className="quick-ask-text-btn" onClick={onOpenChat} title="Open this chat in Ghost Bot">
            <MessageSquare size={13} /> Open in chat
          </button>
        </span>
      </header>
      {(answer.text || answer.error || answer.needsChat) && (
        <div className="quick-ask-answer-body" ref={body}>
          {answer.text && <ReactMarkdown remarkPlugins={[remarkGfm]}>{answer.text}</ReactMarkdown>}
          {answer.needsChat && <p className="quick-ask-answer-note">The bot needs you in the chat (an approval or the computer).</p>}
          {answer.error && <p className="quick-ask-error">{answer.error}</p>}
        </div>
      )}
    </section>
  )
}

/** Beside Sauron in the bar (KHA-129): the bot the router would give the words to, with its model. Click to give it
 *  to another. When two bots fit, both, the picked one lit (Tab switches). A team question: "answers from the team". */
export function RouteChip({ bot, preview, picked, pickIndex, bots, onPickIndex, onOpen }: {
  bot: QuickBot | undefined; preview: Preview | null; picked: boolean; pickIndex: number; bots: QuickBot[]
  onPickIndex: (index: number) => void; onOpen: () => void
}) {
  if (!picked && preview?.kind === 'ask' && (preview.options?.length ?? 0) > 1) {
    return (
      <span className="quick-ask-route-picks" role="radiogroup" aria-label="Two bots fit: who takes it (Tab switches)">
        {(preview.options ?? []).map((o, i) => (
          <button key={o.bot} role="radio" aria-checked={i === pickIndex} className={`quick-ask-route-chip${i === pickIndex ? ' on' : ' off'}`}
            onClick={() => onPickIndex(i)} title={`Give it to ${o.name}`}>
            <BotPicture bot={bots.find((b) => b.profile === o.bot)} size={18} />
            <span>{o.name.split(/\s+/)[0]}</span>
          </button>
        ))}
      </span>
    )
  }
  if (!picked && preview?.kind === 'answer') {
    return <span className="quick-ask-route-chip team" title="A question about your team: answered here, no bot woken, free">team list</span>
  }
  if (!bot) return null
  const model = picked ? '' : modelName(preview?.model?.model)
  const why = picked ? 'you picked' : preview?.reason ?? ''
  return (
    <button key={bot.profile} className="quick-ask-route-chip" onClick={onOpen} aria-haspopup="listbox"
      title={`${bot.name}${why ? ` · ${why}` : ''}. Click (or Tab) to give it to another bot.`}>
      <BotPicture bot={bot} size={18} />
      <span>{bot.name.split(/\s+/)[0]}</span>
      {model && <span className="quick-ask-route-model">{model}</span>}
    </button>
  )
}

/** The router's own answer to a team question ("who handles visas?"): no bot woken, free. */
export function TeamAnswer({ routerName, answer, onClose }: { routerName: string; answer: string; onClose: () => void }) {
  return (
    <section className="quick-ask-answer quick-ask-router-answer" aria-live="polite" aria-label={`${routerName}'s answer`}>
      <header>
        <span className="quick-ask-route-face"><Sauron size={16} label={routerName} /></span>
        <span className="quick-ask-answer-name">{routerName}</span>
        <span className="quick-ask-answer-state">from the team list · no bot woken · free</span>
        <span className="quick-ask-answer-actions">
          <button className="quick-ask-text-btn" onClick={onClose} aria-label="Close the answer"><X size={13} /></button>
        </span>
      </header>
      <div className="quick-ask-answer-body"><ReactMarkdown remarkPlugins={[remarkGfm]}>{answer}</ReactMarkdown></div>
    </section>
  )
}
