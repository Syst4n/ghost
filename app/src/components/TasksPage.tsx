/** The Tasks page (KHA-71). Owner, 9 Dec 2026: it must look and behave like OpenBot's Threads page (rebuilt here,
 *  not copied). A start box with a bot picker; under it the tasks in thin rows grouped Needs you / Working /
 *  Waiting / Archived; a click opens the task in a panel on the right (components/TaskThread). A task started here
 *  waits a few seconds so Undo can take it back. The data is the bots' own chats (lib/tasks.ts). */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Archive, ArchiveRestore, ArrowUp, Check, ChevronDown, ChevronRight, Clock, ChevronLeft, Plus, Search, CircleCheck, CircleSlash, MessageSquare, PanelRight, RotateCcw, Square, Trash2, X } from 'lucide-react'
import { loadChat, useGroove } from '../lib/store'
import { addWords, DictateMic, useDictation } from './DictateMic'
import { onMoved } from '../lib/moved'
import { threadIdOf, threadKey, useThreads } from '../lib/threads'
import { homeBot } from '../lib/home'
import { routerHome, type RouterHomeInput, type RouterSuggestion } from '../lib/routerHome'
import { hub } from '../lib/hub'
import { deleteThread, endThread } from './ThreadParts'
import { useApprovals } from '../lib/approvalsLive'
import { useTaskArchive } from '../lib/taskArchive'
import { useTaskDismiss } from '../lib/taskDismiss'
import { useTaskHold, type HeldTask } from '../lib/taskHold'
import { canDismiss, groupTasks, needsYouCount, ownChatListed, questionsToSkip, SECTION_LABEL, taskOf, taskStatusText, taskTitle, threadTaskOf, wantsThread, workingStatus, type BotTask } from '../lib/tasks'
import { Avatar } from './Avatar'
import { TaskIcon } from './TaskIcon'
import { openTaskInChat, TaskThread } from './TaskThread'
import { openContextMenu } from '../lib/contextMenu'
import { atQuery, routeMessage, sendFeedback, startRouted, useRouter, type RouteDecision } from '../lib/teamRouter'
import { Beacon } from './Beacon'
import { AnimatedAvatar, useShownMode } from './WorkGlyph'
import { workMode } from '../lib/workMode'
import { warmThreads } from '../lib/warmThreads'
import { usePhoneLayout } from '../lib/phoneLayout'
import type { Bot, Routine } from '../types'
import '../styles/tasks.css'

const BUSY = new Set(['sending', 'thinking', 'streaming', 'stopping'])

/** Every visible bot's tasks: the latest request in its chat, and each of its task threads (lib/threads.ts).
 *  Recomputed only when chats, bots, threads or hub approvals change. */
export function useTasks(): BotTask[] {
  const bots = useGroove((s) => s.bots)
  const chats = useGroove((s) => s.chats)
  const approvals = useApprovals((s) => s.list)
  const threads = useThreads((s) => s.byProfile)
  const dismissed = useTaskDismiss((s) => s.keys)
  // Thread chats load in the background, so their state and questions show here and on the badge.
  useEffect(() => {
    const { chats: known } = useGroove.getState()
    warmThreads(bots.flatMap((b) => (threads[b.profile] ?? []).filter((t) => !t.archived && !t.done).map((t) => ({ key: threadKey(b.profile, t.id), created: t.created })))
      .filter(({ key }) => !known[key]).sort((a, b) => b.created - a.created).map(({ key }) => key))
  }, [bots, threads])
  return useMemo(() => bots.filter((b) => !b.hidden).flatMap((b) => {
    const waiting = approvals.filter((a) => a.profile === b.profile).length
    const own = threads[b.profile] ?? []
    // A hub approval ("send this email?") belongs to the thread that is working, else to the bot's chat.
    const busy = [...own].reverse().find((t) => BUSY.has(chats[threadKey(b.profile, t.id)]?.status ?? 'idle'))
    const list = own.map((t) => threadTaskOf({ key: threadKey(b.profile, t.id), title: t.title, created: t.created, done: t.done },
      chats[threadKey(b.profile, t.id)], busy?.id === t.id ? waiting : 0))
    // The bot's own chat is a conversation, not a thread: listed only while it waits for Owner (lib/tasks ownChatListed).
    const main = taskOf(chats[b.profile], busy ? 0 : waiting)
    const shown = main && dismissed.has(main.key) ? { ...main, done: true } : main
    return shown && ownChatListed(shown) && !shown.done ? [shown, ...list] : list
  }), [bots, chats, approvals, threads, dismissed])
}

/** Archived tasks: threads carry it on the hub (every device); tasks from a bot's chat on this device. */
export function useArchived(): ReadonlySet<string> {
  const local = useTaskArchive((s) => s.keys)
  const threads = useThreads((s) => s.byProfile)
  return useMemo(() => {
    const all = new Set(local)
    for (const [profile, rows] of Object.entries(threads)) for (const t of rows) if (t.archived) all.add(threadKey(profile, t.id))
    return all
  }, [local, threads])
}

/** The number on the Tasks button: what waits for Owner to approve or answer. */
export function useNeedsYou(): number {
  return needsYouCount(useTasks())
}

/** A held task shown under Waiting until it goes to the bot. */
function heldAsTask(h: HeldTask): BotTask {
  return { profile: h.profile, chatKey: h.profile, key: h.id, state: 'waiting', request: h.text, from: '', answer: '', ts: h.at / 1000, turn: [], asks: [], pending: 0, questions: [] }
}

/** The router's front door (KHA-124): no bot picker. Owner types the task; the router picks the bot (or Owner names
 *  one with @Name or "give this to Name"), asks when two bots fit, and answers team questions itself. */
function StartBox({ bots, home, onAnswer, onOpen, sendRef }: {
  bots: Bot[]; home: string; onAnswer: (a: RouterNote | undefined) => void; onOpen: (chatKey: string) => void
  /** Lets the page send a suggestion straight away, as if typed. */
  sendRef?: React.MutableRefObject<((text: string) => void) | null>
}) {
  const say = useGroove((s) => s.say)
  const routerName = useRouter((s) => s.settings.name)
  const [text, setText] = useState('')
  const [caret, setCaret] = useState(0)
  const [pick, setPick] = useState(0)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const dictation = useDictation(home, (spoken) => setText((now) => addWords(now, spoken)))
  const { voice, listening } = dictation
  const query = atQuery(text, caret)
  const matches = query === undefined ? [] : bots.filter((b) => {
    const q = query.toLowerCase()
    return b.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || b.profile.startsWith(q)
  }).slice(0, 6)
  const choose = (bot: Bot) => {
    const before = text.slice(0, caret).replace(/@[\w-]*$/, `@${bot.name.split(/\s+/)[0]} `)
    const next = before + text.slice(caret)
    setText(next)
    setPick(0)
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(before.length, before.length); setCaret(before.length) })
  }
  // A routed task gets a thread of its own at once and opens beside the list (Owner, 19 Dec 2026: "when we ask
  // the router a question it should automatically open the routed chat").
  const hand = async (profile: string, task: string, d: RouteDecision, reason: string) => {
    remember({ bot: profile, tier: d.tier, at: Date.now() })
    await startRouted({ profile, task, tier: d.tier, model: d.bot === profile ? d.model?.model : undefined, reason, by: routerName }, onOpen)
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    await run(text)
  }
  useEffect(() => { if (sendRef) sendRef.current = (words: string) => { void run(words) } })
  const run = async (words: string) => {
    const value = words.trim()
    if (!value || !home || busy) return
    setBusy(true)
    onAnswer(undefined)
    try {
      const d = await routeMessage(value, home, lastRoute)
      setText('')
      if (d.kind === 'answer') onAnswer({ kind: 'answer', question: value, text: d.answer ?? '' })
      else if (d.kind === 'ask' && d.options?.length) {
        onAnswer({ kind: 'ask', question: value, text: `${d.options.map((o) => o.name.split(/\s+/)[0]).join(' and ')} both fit. Who should take it?`,
          options: d.options, pickOne: (bot) => {
            onAnswer(undefined)
            sendFeedback('picked', bot)
            void hand(bot, d.task ?? value, d, 'you picked').catch((e: Error) => say(`Not started: ${e.message}`))
          } })
      } else await hand(d.bot ?? home, d.task || value, d, d.reason ?? '')
    } catch (error) {
      // The router failed: say so, and keep the text so nothing is lost.
      setText(value)
      say(`${routerName} couldn't route that: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="task-start" onSubmit={(e) => void submit(e)}>
      <textarea ref={box} rows={1} value={text}
        onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); setPick(0) }}
        onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
        placeholder={dictation.placeholder(`Give ${routerName} a task, or @name a bot`)}
        aria-label={`Give ${routerName} a task`}
        onKeyDown={(e) => {
          if (matches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault()
            setPick((i) => (i + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length)
          } else if (matches.length && (e.key === 'Enter' || e.key === 'Tab')) {
            e.preventDefault()
            choose(matches[Math.min(pick, matches.length - 1)])
          } else if (e.key === 'Enter' && !e.shiftKey) void submit(e)
          else if (e.key === 'Escape' && listening) void voice.finish('cancel')
        }} />
      {matches.length > 0 && (
        <div className="at-menu" role="listbox" aria-label="Bots">
          {matches.map((b, i) => (
            <button type="button" key={b.profile} role="option" aria-selected={i === pick} className={i === pick ? 'on' : ''}
              onMouseDown={(e) => { e.preventDefault(); choose(b) }}>
              <Avatar bot={b} size={18} rest /><span>{b.name}</span><span className="at-job">{b.role}</span>
            </button>
          ))}
        </div>
      )}
      <DictateMic dictation={dictation} disabled={!home} />
      {text.trim() && !listening && voice.status !== 'transcribing' && <button type="submit" className="task-send" disabled={!home || busy} aria-label="Send"><ArrowUp size={16} /></button>}
    </form>
  )
}

interface RouterNote {
  kind: 'answer' | 'ask'
  question: string
  text: string
  options?: { bot: string; name: string }[]
  pickOne?: (bot: string) => void
}

/** The last routed task, so a short follow-up ("cheaper", "try again") stays with that bot. */
let lastRoute: { bot: string; tier?: string; at: number } | undefined
const remember = (r: typeof lastRoute) => { lastRoute = r }

/** The router's own reply under the box: a team answer (no bot woken) or a choice between two bots. */
function RouterReply({ note, bots, onClose }: { note: RouterNote; bots: Bot[]; onClose: () => void }) {
  const name = useRouter((s) => s.settings.name)
  return (
    <div className={note.kind === 'ask' ? 'router-ask' : 'router-answer'} role="status">
      <span className="router-mini"><Beacon size={18} label={name} /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p>{note.text}</p>
        {note.kind === 'ask' ? (
          <div className="row">
            {note.options?.map((o) => {
              const bot = bots.find((b) => b.profile === o.bot)
              return <button type="button" key={o.bot} onClick={() => note.pickOne?.(o.bot)}>{bot && <Avatar bot={bot} size={14} rest />} {o.name}</button>
            })}
          </div>
        ) : <span className="router-free">answered from the team list · no bot woken · free</span>}
      </div>
      <button type="button" className="task-took-x" onClick={onClose} aria-label="Dismiss"><X size={14} /></button>
    </div>
  )
}

/** "Mira took “…”" with Undo (while it still waits to go), Open and a close button. */
function TookStrip({ bots, onOpen }: { bots: Bot[]; onOpen: (chatKey: string) => void }) {
  const last = useTaskHold((s) => s.last)
  const held = useTaskHold((s) => s.held)
  const undo = useTaskHold((s) => s.undo)
  const switchKind = useTaskHold((s) => s.switchKind)
  const dismiss = useTaskHold((s) => s.dismiss)
  if (!last) return null
  const bot = bots.find((b) => b.profile === last.profile)
  const canUndo = held.some((h) => h.id === last.id)
  const title = taskTitle({ request: last.text, answer: '' }, 60)
  return (
    <div className="task-took" role="status">
      {bot && <Avatar bot={bot} size={16} rest />}
      <span className="task-took-who">{bot?.name ?? last.profile}</span>
      <span className="task-took-what">{last.error ? `couldn't start “${taskTitle({ request: last.text, answer: '' }, 40)}”: ${last.error}`
        : last.thread ? `took “${title}” as a thread`
          : `answers “${title}” in its chat`}</span>
      {canUndo && <button type="button" onClick={() => undo(last.id)}>Undo</button>}
      {canUndo && <button type="button" onClick={() => switchKind(last.id)}
        title={last.thread ? 'Send it to the bot\'s chat instead of a new thread' : 'Give it a thread of its own'}>
        {last.thread ? 'Send to chat instead' : 'Make it a thread'}</button>}
      {last.chatKey && <button type="button" onClick={() => onOpen(last.chatKey!)}>Open</button>}
      <button type="button" className="task-took-x" onClick={dismiss} aria-label="Dismiss"><X size={14} /></button>
    </div>
  )
}

/** End / Reopen and Delete for a thread (a task from a bot's own chat is not a thread and has neither). */
export function threadMenu(task: BotTask, bot: Bot | undefined) {
  const id = threadIdOf(task.chatKey)
  if (!id || !bot) return []
  return [
    task.done ? { id: 'reopen', label: 'Reopen thread', icon: RotateCcw, run: () => void endThread(task.profile, id, false) }
      : { id: 'end', label: 'End thread', icon: CircleCheck, run: () => void endThread(task.profile, id) },
    { id: 'delete', label: 'Delete thread', icon: Trash2, danger: true, run: () => void deleteThread(bot, { id, title: taskTitle(task, 60) }) },
  ]
}

/** "Don't answer" (KHA-89): skips the bot's open questions so it stops waiting, then ends the thread (Done on every
 *  device), or, for a bot's own chat, moves it to Done on this device. Only when Owner picks it. */
export function dontAnswer(task: BotTask) {
  const { answer } = useGroove.getState()
  for (const id of questionsToSkip(task)) void answer(task.chatKey, id, '')
  const id = threadIdOf(task.chatKey)
  if (id) void endThread(task.profile, id)
  else useTaskDismiss.getState().dismiss(task.key)
}

/** Re-renders every second while `on`, for the clock on a working row. */
function useSecondTick(on: boolean): number {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    if (!on) return
    setNow(Date.now() / 1000)
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 1000)
    return () => window.clearInterval(timer)
  }, [on])
  return now
}

function TaskRow({ task, bot, open, archived, onOpen, onArchive, side }: {
  task: BotTask; bot?: Bot; open: boolean; archived: boolean; onOpen: () => void; onArchive: () => void; side?: boolean
}) {
  const blue = !archived && !task.done && (task.state === 'approval' || task.state === 'question')
  const phone = usePhoneLayout()
  const held = task.key.startsWith('held-')
  const live = !!task.live && !archived
  // A working row's status is live too: its progress through its own steps and how long it has been on it
  // ("2 of 5 · 3m"); the line under the title says what it is doing, so the step isn't repeated here.
  const now = useSecondTick(live)
  const status = live ? workingStatus(task, now) || 'Working' : taskStatusText(task)
  // Right-click on the Mac and PC (KHA-74): open it, open it in the bot's chat, archive it.
  const menu = (e: React.MouseEvent) => {
    if (phone || held) return
    openContextMenu(e, [
      { id: 'open', label: 'Open', icon: PanelRight, run: onOpen },
      { id: 'chat', label: 'Open in chat', icon: MessageSquare, run: () => openTaskInChat(task) },
      ...(canDismiss(task) ? [{ id: 'skip', label: "Don't answer", icon: CircleSlash, run: () => dontAnswer(task) }] : []),
      { id: 'archive', label: archived ? 'Unarchive' : 'Archive', icon: archived ? ArchiveRestore : Archive, divider: true, run: onArchive },
      ...threadMenu(task, bot),
    ])
  }
  return (
    <div className="task-row-wrap">
      {side ? (
        // The left column (design Thread-Mac): the bot's face, the title, then "Bot · state".
        <button className={`thread-item${open ? ' open' : ''}`} onClick={onOpen} onContextMenu={menu} aria-current={open ? 'true' : undefined}>
          {bot ? <Avatar bot={bot} size={30} rest /> : <span className="task-avatar-missing" />}
          <span className="thread-item-text">
            <span className="thread-item-title">{taskTitle(task)}</span>
            <span className={`thread-item-sub${blue ? ' blue' : ''}`}>{bot ? `${bot.name.split(/\s+/)[0]} · ` : ''}{live ? task.live || status : status.toLowerCase()}</span>
          </span>
        </button>
      ) : <button className={`task-row${open ? ' open' : ''}${live ? ' live' : ''}`} onClick={onOpen} onContextMenu={menu} aria-current={open ? 'true' : undefined}>
        <TaskIcon state={task.state} />
        {live ? (
          // What the bot is doing now, under the title of a working thread (KHA-91).
          <span className="task-row-text">
            <span className="task-row-title">{taskTitle(task)}</span>
            <span className="task-row-live" role="status" aria-live="polite">{task.live}</span>
          </span>
        ) : <span className="task-row-title">{taskTitle(task)}</span>}
        <span className={`task-row-status${blue ? ' blue' : ''} state-${task.state}${live ? ' clock' : ''}`}>{status}</span>
        {bot ? <Avatar bot={bot} size={18} rest /> : <span className="task-avatar-missing" />}
      </button>}
      {!held && !archived && canDismiss(task) && (
        <button type="button" className="task-row-skip" onClick={() => dontAnswer(task)} aria-label={`Don't answer: ${taskTitle(task, 60)}`}
          title="Don't answer (moves it to Done)"><X size={13} /></button>
      )}
    </div>
  )
}

/** Which bot's threads to show: one button, and a searchable list of the team (it has to work for many bots). */
function BotFilter({ bots, value, onChange, counts }: {
  bots: Bot[]; value?: string; onChange: (profile: string | undefined) => void; counts: Record<string, number>
}) {
  const [open, setOpen] = useState(false)
  const [find, setFind] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('pointerdown', away)
    return () => window.removeEventListener('pointerdown', away)
  }, [open])
  const picked = bots.find((b) => b.profile === value)
  const f = find.trim().toLowerCase()
  const shown = bots.filter((b) => !f || b.name.toLowerCase().includes(f) || (b.role ?? '').toLowerCase().includes(f))
  const pick = (profile?: string) => { onChange(profile); setOpen(false); setFind('') }
  return (
    <div className="bot-filter" ref={box}>
      <button type="button" className="bot-filter-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        {picked ? <Avatar bot={picked} size={18} rest /> : <span className="bot-filter-all" aria-hidden="true" />}
        <span>{picked ? picked.name : 'All bots'}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="bot-filter-menu" role="listbox" aria-label="Show threads of"
          onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}>
          <label className="bot-filter-search"><Search size={13} />
            <input autoFocus value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a bot"
              onKeyDown={(e) => { if (e.key === 'Enter' && shown[0]) pick(shown[0].profile) }} />
          </label>
          <div className="bot-filter-list">
            {!f && (
              <button type="button" role="option" aria-selected={!value} className={!value ? 'on' : ''} onClick={() => pick(undefined)}>
                <span className="bot-filter-all" aria-hidden="true" /><span className="bot-filter-name">All bots</span>
                {!value && <Check size={14} />}
              </button>
            )}
            {shown.map((b) => (
              <button type="button" role="option" key={b.profile} aria-selected={value === b.profile}
                className={value === b.profile ? 'on' : ''} onClick={() => pick(b.profile)}>
                <Avatar bot={b} size={20} rest />
                <span className="bot-filter-name">{b.name}</span>
                <span className="bot-filter-count">{counts[b.profile] ?? 0}</span>
                {value === b.profile && <Check size={14} />}
              </button>
            ))}
            {!shown.length && <p className="threads-none">No bot called that.</p>}
          </div>
        </div>
      )}
    </div>
  )
}

/** The bot at the top of an open thread, alive as in its own chat. */
function ThreadHeadAvatar({ bot, chatKey }: { bot: Bot; chatKey: string }) {
  const chat = useGroove((s) => s.chats[chatKey])
  const mode = useShownMode(workMode(chat), true)
  return <span className="head-avatar"><AnimatedAvatar bot={bot} size={56} mode={mode} rest /></span>
}

/** Upcoming routines of every shown bot, for the router's page (read again every 5 minutes while it is open). */
function useRoutinesSoon(bots: Bot[]): RouterHomeInput['routines'] {
  const [list, setList] = useState<RouterHomeInput['routines']>([])
  const profiles = bots.map((b) => b.profile).join(',')
  useEffect(() => {
    if (!profiles) return
    let gone = false
    const read = () => void Promise.all(profiles.split(',').map((profile) =>
      hub.rest<{ routines?: Routine[] }>(`/api/routines?profile=${encodeURIComponent(profile)}`)
        .then((d) => (d.routines ?? []).map((routine) => ({ profile, routine }))).catch(() => [])))
      .then((rows) => { if (!gone) setList(rows.flat()) })
    read()
    const timer = setInterval(read, 5 * 60_000)
    return () => { gone = true; clearInterval(timer) }
  }, [profiles])
  return list
}

/** The time, a minute at a time, so the headline and "in 12 min" stay true. */
function useMinute(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(t) }, [])
  return now
}

/** The rows under the router's box: what to open, or an ask to hand him. */
function RouterSuggestions({ items, bots, onPick }: { items: RouterSuggestion[]; bots: Bot[]; onPick: (s: RouterSuggestion) => void }) {
  if (!items.length) return null
  return (
    <div className="router-suggest" role="list" aria-label="Suggestions">
      {items.map((item) => {
        const bot = item.profile ? bots.find((b) => b.profile === item.profile) : undefined
        return (
          <button type="button" role="listitem" key={item.id} className={`router-suggest-row tone-${item.tone}`} onClick={() => onPick(item)}
            aria-label={item.detail ? `${item.text}, ${item.detail}` : item.text}>
            {bot ? <Avatar bot={bot} size={item.detail ? 26 : 18} rest /> : item.tone === 'routine' ? <Clock size={15} /> : null}
            <span className="router-suggest-body">
              <span className="router-suggest-text">{item.text}</span>
              {item.detail && <span className="router-suggest-detail">{item.detail}</span>}
            </span>
            {item.action.kind !== 'send' && <ChevronRight size={14} className="router-suggest-go" />}
          </button>
        )
      })}
    </div>
  )
}

export function TasksPage() {
  const allBots = useGroove((s) => s.bots)
  const bots = useMemo(() => allBots.filter((b) => !b.hidden), [allBots])
  const tasks = useTasks()
  const held = useTaskHold((s) => s.held)
  const archived = useArchived()
  const toggleLocal = useTaskArchive((s) => s.toggle)
  const updateThread = useThreads((s) => s.update)
  const say = useGroove((s) => s.say)
  const [openKey, setOpenKey] = useState<string>()
  const home = homeBot(bots)?.profile ?? ''
  const routerName = useRouter((st) => st.settings.name)
  const loadRouter = useRouter((st) => st.load)
  useEffect(() => { void loadRouter() }, [loadRouter])
  const [note, setNote] = useState<RouterNote>()
  // What the router's page says and offers (lib/routerHome.ts, Owner 20 Dec 2026): what waits on you, answers to
  // read, a routine due, then asks for the time of day, instead of fixed examples.
  const send = useRef<((text: string) => void) | null>(null)
  const unread = useGroove((s) => s.unread)
  const routines = useRoutinesSoon(bots)
  const now = useMinute()
  const [visit] = useState(() => Math.random())
  const front = useMemo(() => routerHome({ bots, tasks, hidden: archived, unread, routines, now, pick: visit }),
    [bots, tasks, archived, unread, routines, now, visit])
  const suggest = (item: RouterSuggestion) => {
    const a = item.action
    if (a.kind === 'send') send.current?.(a.text)
    else if (a.kind === 'routine') { void useGroove.getState().openBot(a.profile); useGroove.getState().set({ panelOpen: true, panel: 'activity', phoneDetail: 'routines' }) }
    else if (threadIdOf(a.chatKey)) { setOpenKey(a.chatKey); void loadChat(a.chatKey) }
    else openTaskInChat({ profile: a.profile, chatKey: a.chatKey })
  }
  const [botFilter, setBotFilter] = useState<string>()
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const startBox = useRef<HTMLDivElement>(null)
  const q = query.trim().toLowerCase()
  const shownTasks = [...tasks, ...held.map(heldAsTask)].filter((t) => (!botFilter || t.profile === botFilter) &&
    (!q || `${taskTitle(t, 200)} ${t.request} ${t.answer}`.toLowerCase().includes(q)))
  const groups = groupTasks(shownTasks, archived)
  const withThreads = bots.filter((b) => tasks.some((t) => t.profile === b.profile))
  // The router's chip at the top of an open thread (as Mira's is in her chat): back to the router for a new task.
  const askRouter = () => { setOpenKey(undefined); requestAnimationFrame(() => startBox.current?.querySelector('textarea')?.focus()) }
  // The open thread's bot handed the job to another one: go on there (KHA-133).
  useEffect(() => onMoved(({ from, to }) => {
    if (from !== openKey) return
    setOpenKey(to)
    void loadChat(to)
  }), [openKey])
  useEffect(() => { if (openKey) void loadChat(openKey) }, [openKey])
  const current = openKey ? tasks.find((t) => t.chatKey === openKey) : undefined
  const toggleArchive = (task: BotTask) => {
    if (task.chatKey === task.profile) return toggleLocal(task.key)
    const id = task.chatKey.slice(task.profile.length + 1)
    updateThread(task.profile, id, { archived: !archived.has(task.key) }).catch((e: Error) => say(`Not archived: ${e.message}`))
  }
  const currentBot = current && bots.find((b) => b.profile === current.profile)
  useEffect(() => {
    if (!current) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) setOpenKey(undefined) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [current])
  const empty = !groups.length
  const set = useGroove((s) => s.set)
  const [closed, setClosed] = useState<Set<string>>(() => new Set(['done', 'archived']))
  const fold = (key: string) => setClosed((old) => {
    const next = new Set(old)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  })
  const list = groups.map((g) => (
    <section key={g.section} className="tasks-group" aria-label={SECTION_LABEL[g.section]}>
      <h3 className="tasks-group-title">
        <button type="button" className="thread-fold" aria-expanded={!!q || !closed.has(g.section)} disabled={!!q} onClick={() => fold(g.section)}>
          {SECTION_LABEL[g.section]} <span>{g.tasks.length}</span>
          {!q && (closed.has(g.section) ? <ChevronRight size={14} /> : <ChevronDown size={14} />)}
        </button>
      </h3>
      {(q || !closed.has(g.section)) && g.tasks.map((t) => (
        <TaskRow key={t.key} task={t} bot={bots.find((b) => b.profile === t.profile)}
          open={t.chatKey === current?.chatKey && !t.key.startsWith('held-')} archived={g.section === 'archived'}
          onOpen={() => { if (!t.key.startsWith('held-')) { setOpenKey(t.chatKey); void loadChat(t.chatKey) } }}
          onArchive={() => toggleArchive(t)} side />
      ))}
    </section>
  ))
  // Design (Thread-Mac, Owner 19 Dec 2026): the threads on the left, the router or the open thread on the right.
  return (
    <div className={`tasks-page${current ? ' with-panel' : ''}`}>
      <aside className="threads-list scroll" aria-label="Threads">
        <header className="threads-list-head drag" data-tauri-drag-region>
          <button className="icon-btn tasks-phone-back no-drag" onClick={() => set({ page: 'chat', mobileView: 'list' })} aria-label="Back to bots"><ChevronLeft size={20} /></button>
          <h2>Threads</h2>
          <button type="button" className={`icon-btn no-drag${searching ? ' on' : ''}`} aria-label="Search threads" aria-pressed={searching}
            onClick={() => { setSearching(!searching); if (searching) setQuery('') }}><Search size={16} /></button>
          <button type="button" className="icon-btn no-drag" aria-label="New task" title="New task" onClick={askRouter}><Plus size={18} /></button>
        </header>
        {/* The router sits in the middle of the threads column, as the main bot does in the bots column. */}
        <button type="button" className={`threads-router${current ? '' : ' active'}`} onClick={askRouter} title={`Ask ${routerName} something new`}>
          <Beacon size={40} label={routerName} />
          <span>{routerName}</span>
        </button>
        {searching && (
          <input className="field threads-search" autoFocus value={query} placeholder="Search threads"
            onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); setSearching(false) } }} />
        )}
        {withThreads.length > 1 && (
          <BotFilter bots={withThreads} value={botFilter} onChange={setBotFilter}
            counts={Object.fromEntries(withThreads.map((b) => [b.profile, tasks.filter((t) => t.profile === b.profile).length]))} />
        )}
        {list.length ? list : <p className="threads-none">{q || botFilter ? 'No threads match.' : 'No threads yet.'}</p>}
      </aside>
      {!current && (
        <div className="tasks-main scroll">
          <div className="tasks-col empty" ref={startBox}>
            <div className="router-hero">
              <Beacon size={120} big glow label={routerName} />
              <span className="router-label">{routerName}</span>
              <h1>{front.title}</h1>
              <p className="router-sub">{front.sub ?? 'Give me a task and I\'ll pick the bot and model. Type @ to name one yourself.'}</p>
            </div>
            <StartBox bots={bots} home={home} sendRef={send} onAnswer={setNote} onOpen={(key) => { setOpenKey(key); void loadChat(key) }} />
            {note && <RouterReply note={note} bots={bots} onClose={() => setNote(undefined)} />}
            {!note && <RouterSuggestions items={front.suggestions} bots={bots} onPick={suggest} />}
            <TookStrip bots={bots} onOpen={(key) => (threadIdOf(key) ? setOpenKey(key) : openTaskInChat({ profile: key, chatKey: key }))} />
          </div>
        </div>
      )}
      {current && currentBot && (
        <div className="threads-right">
        <header className="router-head drag" data-tauri-drag-region>
          <button type="button" className="router-chip no-drag" onClick={() => openTaskInChat(current)} title={`Open ${currentBot.name}'s chat`}>
            <ThreadHeadAvatar bot={currentBot} chatKey={current.chatKey} />
            <span className="router-chip-name">{currentBot.name}</span>
          </button>
        </header>
        <TaskThread key={current.chatKey} task={current} bot={currentBot} bots={bots} archived={archived.has(current.key)}
          onMoved={(key) => { setOpenKey(key); void loadChat(key) }}
          onArchive={() => toggleArchive(current)} onClose={() => setOpenKey(undefined)} />
        </div>
      )}
    </div>
  )
}
