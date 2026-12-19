/** The Tasks page (KHA-71). Owner, 9 Dec 2026: it must look and behave like OpenBot's Threads page (rebuilt here,
 *  not copied). A start box with a bot picker; under it the tasks in thin rows grouped Needs you / Working /
 *  Waiting / Archived; a click opens the task in a panel on the right (components/TaskThread). A task started here
 *  waits a few seconds so Undo can take it back. The data is the bots' own chats (lib/tasks.ts). */
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Archive, ArchiveRestore, ArrowUp, ChevronLeft, CircleCheck, CircleSlash, MessageSquare, PanelRight, RotateCcw, Square, Trash2, X } from 'lucide-react'
import { loadChat, useGroove } from '../lib/store'
import { addWords, DictateMic, useDictation } from './DictateMic'
import { threadIdOf, threadKey, useThreads } from '../lib/threads'
import { homeBot } from '../lib/home'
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
import { atQuery, routeMessage, sendFeedback, useRouter, type RouteDecision } from '../lib/teamRouter'
import { Sauron } from './Sauron'
import { usePhoneLayout } from '../lib/phoneLayout'
import type { Bot } from '../types'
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
    for (const b of bots) for (const t of threads[b.profile] ?? []) {
      const key = threadKey(b.profile, t.id)
      if (!t.archived && !useGroove.getState().chats[key]) void loadChat(key)
    }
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
function StartBox({ bots, home, onAnswer }: { bots: Bot[]; home: string; onAnswer: (a: RouterNote | undefined) => void }) {
  const start = useTaskHold((s) => s.start)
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
  const hand = (profile: string, task: string, tier: RouteDecision['tier'], reason: string) => {
    start(profile, task, wantsThread(task), { routed: true, tier, reason })
    remember({ bot: profile, tier, at: Date.now() })
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const value = text.trim()
    if (!value || !home || busy) return
    setBusy(true)
    onAnswer(undefined)
    try {
      const d = await routeMessage(value, home, lastRoute)
      setText('')
      if (d.kind === 'answer') onAnswer({ kind: 'answer', question: value, text: d.answer ?? '' })
      else if (d.kind === 'ask' && d.options?.length) {
        onAnswer({ kind: 'ask', question: value, text: `${d.options.map((o) => o.name.split(/\s+/)[0]).join(' and ')} both fit. Who should take it?`,
          options: d.options, pickOne: (bot) => { onAnswer(undefined); hand(bot, d.task ?? value, d.tier, 'you picked') } })
      } else hand(d.bot ?? home, d.task || value, d.tier, d.reason ?? '')
    } catch (error) {
      // The hub has no router yet (older hub) or it failed: the main bot takes it, as before.
      console.warn('Router: not routed', error)
      setText('')
      start(home, value, wantsThread(value))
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
      {!text.trim() || listening || voice.status === 'transcribing'
        ? <DictateMic dictation={dictation} disabled={!home} />
        : <button type="submit" className="task-send" disabled={!home || busy} aria-label="Send"><ArrowUp size={16} /></button>}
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
      <span className="router-mini"><Sauron size={18} label={name} /></span>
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

/** "Sauron passed this to Chef · kitchen question" with Stronger and Change bot, plus Undo and Open while it applies. */
function TookStrip({ bots, onOpen }: { bots: Bot[]; onOpen: (chatKey: string) => void }) {
  const last = useTaskHold((s) => s.last)
  const held = useTaskHold((s) => s.held)
  const undo = useTaskHold((s) => s.undo)
  const start = useTaskHold((s) => s.start)
  const setTier = useTaskHold((s) => s.setTier)
  const switchKind = useTaskHold((s) => s.switchKind)
  const dismiss = useTaskHold((s) => s.dismiss)
  const routerName = useRouter((s) => s.settings.name)
  const send = useGroove((s) => s.send)
  if (!last) return null
  const bot = bots.find((b) => b.profile === last.profile)
  const canUndo = held.some((h) => h.id === last.id)
  const title = taskTitle({ request: last.text, answer: '' }, 60)
  const stronger = () => {
    sendFeedback('stronger', last.profile)
    if (canUndo) setTier(last.id, 'deep')
    else if (last.chatKey) void send(last.chatKey, 'Take another, more careful pass at this.', { tier: 'deep' })
  }
  const changeBot = (e: React.MouseEvent) => {
    openContextMenu(e, bots.filter((b) => b.profile !== last.profile).map((b) => ({
      id: b.profile, label: b.name, run: () => {
        sendFeedback('change', last.profile, b.profile)
        if (canUndo) undo(last.id)
        start(b.profile, last.text, last.thread, { routed: true, tier: last.tier, reason: 'you picked' })
      },
    })))
  }
  if (last.routed && !last.error) {
    const model = bot?.models?.mode === 'auto' ? (last.tier === 'deep' ? bot.models.deep?.model : bot.models.fast?.model) : bot?.model?.model
    return (
      <div className="task-took" role="status">
        <span className="router-mini"><Sauron size={16} label={routerName} pass /></span>
        <span className="task-took-what">{routerName} passed this to <b>{bot?.name.split(/\s+/)[0] ?? last.profile}</b>
          {model ? ` · ${model.replace(/^gpt-[\d.]+-/, '').replace(/^./, (c) => c.toUpperCase())}` : ''}
          {last.reason ? <span className="took-reason"> · {last.reason}</span> : null}</span>
        {last.tier !== 'deep' && <button type="button" onClick={stronger} title="Use the bot's stronger model">Stronger</button>}
        <button type="button" onClick={changeBot}>Change bot</button>
        {canUndo && <button type="button" onClick={() => undo(last.id)}>Undo</button>}
        {last.chatKey && <button type="button" onClick={() => onOpen(last.chatKey!)}>Open</button>}
        <button type="button" className="task-took-x" onClick={dismiss} aria-label="Dismiss"><X size={14} /></button>
      </div>
    )
  }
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

function TaskRow({ task, bot, open, archived, onOpen, onArchive }: {
  task: BotTask; bot?: Bot; open: boolean; archived: boolean; onOpen: () => void; onArchive: () => void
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
      <button className={`task-row${open ? ' open' : ''}${live ? ' live' : ''}`} onClick={onOpen} onContextMenu={menu} aria-current={open ? 'true' : undefined}>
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
      </button>
      {!held && !archived && canDismiss(task) && (
        <button type="button" className="task-row-skip" onClick={() => dontAnswer(task)} aria-label={`Don't answer: ${taskTitle(task, 60)}`}
          title="Don't answer (moves it to Done)"><X size={13} /></button>
      )}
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
  const groups = groupTasks([...tasks, ...held.map(heldAsTask)], archived)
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
  return (
    <div className={`tasks-page${current ? ' with-panel' : ''}`}>
      <div className="tasks-main scroll">
        {/* The phone has no side column: a back button to the bots. */}
        <header className="tasks-phone-head">
          <button className="icon-btn" onClick={() => set({ page: 'chat', mobileView: 'list' })} aria-label="Back to bots"><ChevronLeft size={20} /></button>
          <h2>Threads</h2>
        </header>
        <div className={`tasks-col${empty ? ' empty' : ''}`}>
          <div className="router-hero">
            <Sauron size={empty ? 120 : 84} big glow label={routerName} />
            <span className="router-label">{routerName} · your router</span>
            <h1>Who should I put to work?</h1>
          </div>
          <StartBox bots={bots} home={home} onAnswer={setNote} />
          {note && <RouterReply note={note} bots={bots} onClose={() => setNote(undefined)} />}
          <TookStrip bots={bots} onOpen={(key) => (threadIdOf(key) ? setOpenKey(key) : openTaskInChat({ profile: key, chatKey: key }))} />
          {groups.map((g) => (
            <section key={g.section} className="tasks-group" aria-label={SECTION_LABEL[g.section]}>
              <h3 className="tasks-group-title">{SECTION_LABEL[g.section]} <span>{g.tasks.length}</span></h3>
              {g.tasks.map((t) => (
                <TaskRow key={t.key} task={t} bot={bots.find((b) => b.profile === t.profile)}
                  open={t.chatKey === current?.chatKey && !t.key.startsWith('held-')} archived={g.section === 'archived'}
                  onOpen={() => { if (!t.key.startsWith('held-')) { setOpenKey(t.chatKey); void loadChat(t.chatKey) } }}
                  onArchive={() => toggleArchive(t)} />
              ))}
            </section>
          ))}
        </div>
      </div>
      {current && currentBot && (
        <TaskThread key={current.chatKey} task={current} bot={currentBot} archived={archived.has(current.key)}
          onArchive={() => toggleArchive(current)} onClose={() => setOpenKey(undefined)} />
      )}
    </div>
  )
}
