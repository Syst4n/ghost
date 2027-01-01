/**
 * The open task on the Tasks page (KHA-71), as OpenBot's thread panel: a header with the task's state and title,
 * Archive, Open in chat and Close; the task as a chat (your request in the bot's colour, the steps line, the
 * answer); the "needs you" card; and a message box for this task. Built from the chat's own pieces.
 */
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { Archive, ArchiveRestore, ArrowUp, CircleCheck, MessageSquare, RotateCcw, Square, Trash2, TriangleAlert, X } from 'lucide-react'
import { useGroove } from '../lib/store'
import { foldRelays, isSilent } from '../lib/chat'
import { accentVars } from './Avatar'
import { ApprovalCard, ComputerCard, MetaLine, ToolRow } from './Cards'
import { Bubble, groupItems, StatusLine } from './ChatView'
import { workMode } from '../lib/workMode'
import { QuestionsCard } from './QuestionsCard'
import { NeedsYouCard } from './NeedsYouCard'
import { addWords, DictateMic, useDictation } from './DictateMic'
import { TaskIcon } from './TaskIcon'
import { taskTitle, type BotTask } from '../lib/tasks'
import { threadIdOf, useThreads } from '../lib/threads'
import { modelLabel, sendFeedback, startRouted } from '../lib/teamRouter'
import { openContextMenu } from '../lib/contextMenu'
import { Avatar } from './Avatar'
import { Beacon } from './Beacon'
import { deleteThread, endThread } from './ThreadParts'
import type { Bot } from '../types'
import { followsBottom } from '../lib/followBottom'

function dayLine(ts?: number): string {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return `Today ${time}`
  const yesterday = new Date(today.getTime() - 86_400_000)
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`
}

/** "Beacon → Chef · passed this to Chef · Luna · kitchen question  [Stronger] [Change bot]", as a divider under your
 *  request (KHA-124 design, Thread-Mac). Only on threads the router handed over. */
function RouteLine({ task, bot, bots, onMoved }: { task: BotTask; bot: Bot; bots: Bot[]; onMoved: (key: string) => void }) {
  const id = threadIdOf(task.chatKey)
  const route = useThreads((s) => (id ? s.byProfile[task.profile]?.find((t) => t.id === id)?.route : undefined))
  const send = useGroove((s) => s.send)
  const say = useGroove((s) => s.say)
  if (!route?.by || !id) return null
  const strongModel = bot.models?.mode === 'auto' ? bot.models.deep?.model : undefined
  const canStep = !!strongModel && route.tier !== 'deep' && strongModel !== route.model
  const stronger = () => {
    sendFeedback('stronger', task.profile)
    void useThreads.getState().update(task.profile, id, { route: { ...route, tier: 'deep', model: strongModel, reason: 'you asked for stronger' } })
    void send(task.chatKey, 'Take another, more careful pass at this.', { tier: 'deep' })
  }
  const change = (e: React.MouseEvent) => openContextMenu(e, bots.filter((b) => b.profile !== task.profile).map((b) => ({
    id: b.profile, label: b.name, run: () => {
      sendFeedback('change', task.profile, b.profile)
      startRouted({ profile: b.profile, task: task.request, reason: 'you moved it', by: route.by ?? 'Router' }, onMoved)
        .catch((err: Error) => say(`Not moved: ${err.message}`))
    },
  })))
  const first = bot.name.split(/\s+/)[0]
  return (
    <div className="handoff-line" role="note">
      <span className="handoff-who"><Beacon size={14} label={route.by} /><span aria-hidden="true">→</span><Avatar bot={bot} size={16} rest /></span>
      <span className="handoff-text"><b className="handoff-by">{route.by}</b> passed this to <b>{first}</b>
        {route.model ? ` · ${modelLabel(route.model)}` : ''}{route.reason ? ` · ${route.reason}` : ''}</span>
      <span className="handoff-acts">
        {canStep && <button type="button" onClick={stronger}>Stronger</button>}
        <button type="button" onClick={change}>Change bot</button>
      </span>
    </div>
  )
}

function Transcript({ task, bot, bots, onMoved }: { task: BotTask; bot: Bot; bots: Bot[]; onMoved: (key: string) => void }) {
  const chat = useGroove((s) => s.chats[task.chatKey])
  const send = useGroove((s) => s.send)
  const scroller = useRef<HTMLDivElement>(null)
  // Waiting permissions and questions are in the "needs you" card below, not in the chat.
  const working = task.state === 'working' || task.state === 'waiting'
  // As in the bot's chat: a teammate's answer is a "Message from" line, the asking bot tells Owner (KHA-76).
  const rows = useMemo(() => groupItems(foldRelays(task.turn.filter((i) => !(i.kind === 'approval' && i.status === 'open') &&
    !((i.kind === 'assistant' || i.kind === 'incoming') && isSilent(i.text))), working), working), [task.turn, working])
  // Stays on the newest message as it grows or arrives, like the bot's own chat, unless Owner scrolled up to read
  // (Owner, 19 Dec 2026: "i need to scroll down to see it"). A reply arrives whole, so the row count can stay the
  // same while the page grows: the inner box's size is what's watched.
  const [limit, setLimit] = useState(18)
  const stick = useRef(true)
  const lastTop = useRef(0)
  const inner = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    stick.current = true
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [task.key])
  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [rows.length, working])
  useEffect(() => {
    const box = inner.current
    if (!box) return
    let frame = 0
    const ro = new ResizeObserver(() => {
      if (!stick.current || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const el = scroller.current
        if (el) el.scrollTop = el.scrollHeight
      })
    })
    ro.observe(box)
    return () => { ro.disconnect(); cancelAnimationFrame(frame) }
  }, [])
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    stick.current = followsBottom(stick.current, lastTop.current, el.scrollTop, el.scrollHeight - el.scrollTop - el.clientHeight)
    lastTop.current = el.scrollTop
  }
  return (
    <div className="task-thread scroll" ref={scroller} onScroll={onScroll}>
      <div className="transcript-inner task-thread-inner" ref={inner}>
        {task.ts && <div className="task-day">{dayLine(task.ts)}</div>}
        {chat?.status === 'opening' && <span className="spinner sm" role="status" aria-label="Loading thread" />}
        {rows.length > limit && <button className="thread-fold" onClick={() => { stick.current = false; setLimit((n) => n + 20) }}>Earlier messages</button>}
        {rows.slice(-limit).map((it, offset) => {
          const index = Math.max(0, rows.length - limit) + offset
          let row: React.ReactNode = null
          switch (it.kind) {
            case 'user':
            case 'incoming':
              row = <Bubble item={it} bot={bot} animate={false} chatKey={task.chatKey} />
              break
            case 'assistant':
              row = (!it.text.trim() && !it.image) || it.streaming ? null : <Bubble item={it} bot={bot} animate={false} chatKey={task.chatKey} />
              break
            case 'meta': row = <MetaLine item={it} from={task.profile} />; break
            case 'tools': row = <ToolRow tools={it.tools} />; break
            case 'computer': row = <ComputerCard item={it} />; break
            case 'approval': row = <ApprovalCard item={it} profile={task.chatKey} />; break
            case 'error':
              row = (
                <div className="error-line">
                  <TriangleAlert size={14} />
                  <span className="selectable">{it.text}</span>
                  {task.state === 'failed' && index === rows.length - 1 && task.request && (
                    <button type="button" className="task-retry" onClick={() => void send(task.chatKey, task.request)}>
                      <RotateCcw size={13} /> Retry
                    </button>
                  )}
                </div>
              )
              break
          }
          const firstAsk = it.kind === 'user' && rows.findIndex((r) => r.kind === 'user') === index
          return <Fragment key={it.id}>{row}{firstAsk && <RouteLine task={task} bot={bot} bots={bots} onMoved={onMoved} />}</Fragment>
        })}
        {working && <StatusLine text={task.state === 'waiting' ? 'Waiting' : chat?.activity ?? 'Thinking'} mode={workMode(chat) === 'question' ? 'question' : task.state === 'waiting' ? 'waiting' : workMode(chat) ?? 'thinking'} todos={chat?.todos} profile={task.profile} botName={bot.name} />}
      </div>
    </div>
  )
}

function ThreadComposer({ task, name, focusKey }: { task: BotTask; name: string; focusKey: number }) {
  const send = useGroove((s) => s.send)
  const answer = useGroove((s) => s.answer)
  const stop = useGroove((s) => s.stop)
  // Reply on a message of this thread quotes it here, and goes with the next message (KHA-77).
  const reply = useGroove((s) => s.replyTo[task.chatKey])
  const setReply = useGroove((s) => s.setReply)
  const [text, setText] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (focusKey) box.current?.focus() }, [focusKey])
  // An open question takes the typed text as its answer ("Something else" or no answers to pick).
  const ask = task.asks.find((a) => a.ask === 'clarify')
  const working = task.state === 'working' || task.state === 'waiting'
  const dictation = useDictation(task.profile, (spoken) => setText((now) => addWords(now, spoken)))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const value = text.trim()
    if (!value) return
    if (ask) void answer(task.chatKey, ask.id, value)
    else void send(task.chatKey, value)
    setText('')
  }
  return (
    <form className="task-reply" onSubmit={submit}>
      {reply && (
        <div className="task-reply-quote">
          <span>{reply.snippet}</span>
          <button type="button" onClick={() => setReply(task.chatKey, undefined)} aria-label={`Cancel reply to ${reply.name}`}><X size={13} /></button>
        </div>
      )}
      <textarea ref={box} value={text} rows={1} placeholder={dictation.placeholder(ask ? 'Type your answer' : `Message ${name} in this thread`)}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) submit(e)
          else if (e.key === 'Escape' && dictation.listening) void dictation.voice.finish('cancel')
        }} />
      {/* The mic (and Stop while the bot works); once something is typed, Send beside the mic (KHA-139). */}
      <DictateMic dictation={dictation} />
      {working && !text.trim()
        ? <button className="task-send" type="button" onClick={() => void stop(task.chatKey)} aria-label="Stop"><Square size={11} fill="currentColor" /></button>
        : text.trim() && !dictation.listening ? <button className="task-send" type="submit" aria-label="Send"><ArrowUp size={16} /></button> : null}
    </form>
  )
}

/** Opens the bot's chat with this task's thread open in it (the bot's own chat for a task that started there). */
export function openTaskInChat(task: Pick<BotTask, 'profile' | 'chatKey'>) {
  const state = useGroove.getState()
  state.set({ page: 'chat', mobileView: 'chat', chatTab: { ...state.chatTab, [task.profile]: task.chatKey } })
  void state.openBot(task.profile)
}

export function TaskThread({ task, bot, bots = [], archived, onArchive, onClose, onMoved = () => {} }: {
  task: BotTask; bot: Bot; bots?: Bot[]; archived: boolean; onArchive: () => void; onClose: () => void; onMoved?: (key: string) => void
}) {
  const [focusKey, setFocusKey] = useState(0)
  // The step a permission waits on: the command of the tool call still running.
  const running = [...task.turn].reverse().find((i) => i.kind === 'tool' && i.status === 'running')
  const step = running?.kind === 'tool' ? String(running.args?.command ?? running.args?.path ?? running.label ?? '') || undefined : undefined
  const openInChat = () => openTaskInChat(task)
  const threadId = threadIdOf(task.chatKey)
  return (
    <section className="task-panel" aria-label={taskTitle(task)} style={accentVars(bot) as CSSProperties}>
      <header className="task-panel-head">
        <TaskIcon state={task.state} />
        <h2 className="task-panel-title">{taskTitle(task, 60)}</h2>
        {threadId && (task.done
          ? <button className="task-head-btn" onClick={() => void endThread(task.profile, threadId, false)} aria-label="Reopen thread" title="Reopen thread"><RotateCcw size={15} /></button>
          : <button className="task-head-btn" onClick={() => void endThread(task.profile, threadId)} aria-label="End thread" title="End thread (moves it to Done)"><CircleCheck size={16} /></button>)}
        {threadId && <button className="task-head-btn" onClick={() => void deleteThread(bot, { id: threadId, title: taskTitle(task, 60) }).then((gone) => { if (gone) onClose() })}
          aria-label="Delete thread" title="Delete thread"><Trash2 size={15} /></button>}
        <button className="task-head-btn" onClick={onArchive} aria-label={archived ? 'Unarchive' : 'Archive'} title={archived ? 'Unarchive' : 'Archive'}>
          {archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
        </button>
        <button className="task-head-btn" onClick={openInChat} aria-label="Open in chat" title="Open in chat"><MessageSquare size={16} /></button>
        <button className="task-head-btn" onClick={onClose} aria-label="Close panel" title="Close (Esc)"><X size={17} /></button>
      </header>
      <Transcript task={task} bot={bot} bots={bots} onMoved={onMoved} />
      <div className="task-foot">
        <NeedsYouCard profile={task.chatKey} actionsOf={task.pending ? task.profile : undefined} name={bot.name} asks={task.asks} step={step} />
        {!task.asks.length && !task.pending && <QuestionsCard chatKey={task.chatKey} name={bot.name} questions={task.questions} />}
        <ThreadComposer task={task} name={bot.name} focusKey={focusKey} />
      </div>
    </section>
  )
}
