/**
 * Tasks (KHA-71): each bot's latest piece of work, read from its chat, as one task Owner follows and answers from
 * the Tasks page. Layout and behaviour follow OpenBot's Threads page, which Owner asked for on 9 Dec 2026 (looked
 * at, not copied: its license forbids that). Groups: Needs you (answered, or waiting for Owner), Working, Waiting
 * (sent, not picked up yet), Archived. An answered task stays under Needs you until Owner archives it.
 * No package imports: the app tests run this file directly in Node.
 */
import type { ApprovalItem, ChatState, Item } from '../types'

export type TaskState = 'approval' | 'question' | 'working' | 'waiting' | 'failed' | 'stopped' | 'answered'
export type TaskSection = 'needs' | 'working' | 'waiting' | 'done' | 'archived'

export interface BotTask {
  profile: string
  /** The chat it lives in: the profile for the bot's own chat, or a thread's key (lib/threads.ts). */
  chatKey: string
  /** A thread's own name; tasks from the bot's chat show their request instead. */
  title?: string
  /** Owner ended the thread ("End thread", kept on the hub): it sits in the Done group. */
  done?: boolean
  /** Stable for one request: the archive remembers it, a new request gets a new one. */
  key: string
  state: TaskState
  /** What Owner (or a teammate bot) asked for. */
  request: string
  /** Who asked: '' for Owner, else the bot's profile. */
  from: string
  /** The bot's answer so far (the last answer bubble of the turn). */
  answer: string
  ts?: number
  /** The chat's items from the request on: what the task panel draws. */
  turn: Item[]
  /** Hermes approvals and questions of this chat still waiting for Owner. */
  asks: ApprovalItem[]
  /** Hub approvals ("Needs your OK" cards) of this bot. */
  pending: number
  activity?: string
  /** One sentence on what the bot is doing now, under a working row (KHA-91). */
  live?: string
  /** When the bot started on Owner's latest request in it, in seconds: the clock on a working row. */
  startedAt?: number
  /** The bot's own task list for the running turn (Hermes todo tool): how many of its steps are done. */
  progress?: { done: number; total: number }
  error?: string
  /** Questions the bot wrote in its last answer, for Owner to answer (Owner, 9 Dec 2026: "it shouldn't be silent"). */
  questions: TextQuestion[]
}

/** A question a bot wrote in its answer, and the choices it offered, if any ("beaches or city sightseeing"). */
export interface TextQuestion { text: string; choices: string[] }

/** Words a question part starts with, so "where …, how many …, and what's …?" splits into three questions. */
const QUESTION_START = /^(?:(?:and|also|or|so|plus)\s+)?(?:(?:roughly|approximately|just|ideally)\s+)?(?:who|whom|whose|what|what's|whats|when|where|which|why|how|would|will|do|does|did|are|is|can|could|should|shall|have|has|any|anything|want|wanna)\b/i
const LEAD_IN = /^(?:(?:also|and|so|plus|lastly|finally|oh)\b[,:]?\s+)+/i
const MAX_QUESTIONS = 8

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** "Would you prefer beaches or city sightseeing?" offers two answers to pick from. */
function choicesOf(question: string): string[] {
  const m = /\b(?:prefer|rather|like|want)\s+(.+?)\s+or\s+(.+?)\?$/i.exec(question)
  if (!m) return []
  const first = m[1].replace(/^(?:to\s+|a\s+|an\s+|the\s+)/i, '')
  return [first, m[2]].map((c) => capital(c.trim())).filter((c) => c.length > 0 && c.length <= 60 && !c.includes(','))
}

/** One sentence that ends in "?", split into its questions when it lists several. */
function splitQuestion(sentence: string): string[] {
  let text = sentence.replace(/^[\s>*#-]*(?:\d+[.)]\s*)?/, '').replace(/\*\*/g, '').trim()
  // "To put together flights: where would you fly from?" asks only the part after the colon.
  const colon = text.lastIndexOf(':')
  if (colon > 0 && QUESTION_START.test(text.slice(colon + 1).trim().replace(LEAD_IN, ''))) text = text.slice(colon + 1).trim()
  text = text.replace(LEAD_IN, '')
  const body = text.replace(/\?+$/, '')
  const parts = body.split(/,\s*/).map((p) => p.trim()).filter(Boolean)
  if (parts.length > 1 && parts.every((p) => QUESTION_START.test(p))) {
    return parts.map((p) => capital(p.replace(/^(?:and|or|plus)\s+/i, '')) + '?')
  }
  return [capital(text)]
}

/**
 * Small talk that ends in "?" but waits for nothing: "I'm good, how are you?", "Anything else I can help with?".
 * KHA-85 (Owner, 10 Dec 2026): a thread where Mira just said hi back sat in Needs you as "Waits for you".
 */
const SMALL_TALK = /^(?:(?:and|so)\s+)?(?:how\s+(?:are|r)\s+(?:you|u)|how\s+about\s+you|and\s+you|you|how(?:'s|\s+is)\s+(?:it\s+going|your\s+(?:day|morning|evening|night|week|weekend)(?:\s+going)?)|how\s+have\s+you\s+been|what(?:'s|\s+is)\s+up|what(?:'s|\s+is)\s+new|(?:is\s+there\s+)?anything\s+else(?:\s+(?:i\s+can|you\s+need|you'd\s+like)\b.*)?|(?:what|how)\s+(?:else\s+)?can\s+i\s+(?:do|help)\b.*|need\s+anything\s+else|what(?:'s|\s+is)\s+on\s+your\s+mind|what\s+are\s+you\s+up\s+to(?:\s+today)?)\s*\?*$/i

export const isSmallTalk = (question: string) => SMALL_TALK.test(question.replace(/[!.,\s]+$/g, '').replace(/^[\s*_]+|[\s*_]+$/g, '').trim())

/** The questions a bot asked in an answer, in order, at most eight. Small talk is not a question to answer. */
export function questionsIn(answer: string): TextQuestion[] {
  const text = answer.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, (m) => m.slice(1, -1))
  const sentences = text.split(/\n+/).flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z*"'(])/))
  const found: TextQuestion[] = []
  for (const sentence of sentences) {
    if (!sentence.trim().endsWith('?')) continue
    for (const q of splitQuestion(sentence.trim())) {
      if (q.length < 4 || isSmallTalk(q) || found.some((f) => f.text === q)) continue
      found.push({ text: q, choices: choicesOf(q) })
    }
  }
  return found.slice(0, MAX_QUESTIONS)
}

/** Owner's answers as one reply: each answered question, then its answer. Blank answers are left out. */
export function replyToQuestions(questions: TextQuestion[], answers: string[]): string {
  const lines = questions.flatMap((q, i) => {
    const a = (answers[i] ?? '').trim()
    return a ? [questions.length === 1 ? a : `${q.text} ${a}`] : []
  })
  return lines.join('\n')
}

export const SECTION_LABEL: Record<TaskSection, string> = { needs: 'Needs you', working: 'Working', waiting: 'Waiting', done: 'Done', archived: 'Archived' }

const SECTION_ORDER: TaskSection[] = ['needs', 'working', 'waiting', 'done', 'archived']

/** Owner, 9 Dec 2026: "group the threads, and the done ones mark them as done and move them to a Done group".
 *  Answered work and threads he ended go to Done; Needs you keeps what waits on him (an OK, an answer, a failure). */
export function taskSection(state: TaskState, archived = false, done = false): TaskSection {
  if (archived && state !== 'working' && state !== 'waiting') return 'archived'
  if (state === 'working') return 'working'
  if (state === 'waiting') return 'waiting'
  if (done || state === 'answered') return 'done'
  return 'needs'
}

/**
 * Whether a bot's own chat shows on the Threads page. Owner, 9 Dec 2026: "the smallest request is making a thread …
 * not every single command should open a thread". A message in a bot's chat is a conversation, not a thread: it is
 * listed only while it waits for Owner (a permission, a question card, a hub OK). Threads are listed always.
 */
export function ownChatListed(task: Pick<BotTask, 'asks' | 'pending'> | null): boolean {
  return !!task && (task.asks.length > 0 || task.pending > 0)
}

/** The words at the right end of a row: what the task waits on, or the bot's current step. */
export function taskStatusText(task: Pick<BotTask, 'state' | 'activity'> & { done?: boolean }): string {
  if (task.done && task.state !== 'working' && task.state !== 'waiting') return 'Done'
  switch (task.state) {
    case 'approval':
    case 'question': return 'Waits for you'
    case 'working': return task.activity || 'Working'
    case 'waiting': return 'Waiting'
    case 'failed': return 'Failed'
    case 'stopped': return 'Stopped'
    default: return 'Answered'
  }
}

const WORKING = new Set(['thinking', 'streaming', 'stopping'])
/** Hermes' "[SILENT]" reply: the bot chose to say nothing (same test as lib/chat.ts, kept here for no imports). */
const isSilent = (raw: string) => /^\s*\[SILENT\]\s*$/i.test(raw)

const isTeammateRequest = (it: Item) => it.kind === 'incoming' && it.relay === 'request'

/** Where Owner's latest request starts. A teammate's request is not a task of Owner's (KHA-76: Owner, 9 Dec 2026,
 *  "only the bot I asked answers me"): it stays in the bot-to-bot conversation behind the "Messaged" line. */
function requestIndex(items: Item[]): number {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'user') return i
  return -1
}

/** Where Owner's request ends in a bot's own chat: at the next teammate request, which is that bot's work for a
 *  teammate, not for Owner. */
function requestEnd(items: Item[], start: number): number {
  for (let i = Math.max(start, 0) + 1; i < items.length; i++) if (isTeammateRequest(items[i])) return i
  return items.length
}

/** How long a hand-off counts as still out: a teammate that never answers must not keep a task working forever. */
const HAND_OFF_WAIT_S = 10 * 60

/** The teammates the bot asked in its latest hand-off that have not answered yet (no answer, no failure line). */
export function teammatesOut(turn: Item[], now = Date.now() / 1000): string[] {
  let at = -1
  for (let i = turn.length - 1; i >= 0; i--) {
    const it = turn[i]
    if (it.kind === 'meta' && it.variant === 'messaged') { at = i; break }
  }
  if (at < 0) return []
  const sent = turn[at]
  if (sent.kind !== 'meta' || (sent.ts && now - sent.ts > HAND_OFF_WAIT_S)) return []
  const rest = turn.slice(at + 1)
  if (rest.some((i) => i.kind === 'error' || i.kind === 'user')) return []
  const answered = new Set(rest.flatMap((i) => (i.kind === 'incoming' && i.relay === 'answer' ? [i.from]
    : i.kind === 'meta' && i.variant === 'message-from' ? i.bots ?? [] : [])))
  return (sent.bots ?? []).filter((b) => !answered.has(b))
}

/** A task thread (lib/threads.ts) as the Tasks page needs it. */
export interface TaskThreadInfo {
  key: string
  title: string
  /** Seconds. */
  created: number
  /** Ended by Owner (hub thread row `done`). */
  done?: boolean
}

/** The profile in a chat key ("mira" or "mira~thread"); kept here so this file needs no imports. */
export const chatProfile = (key: string) => key.split('~')[0]

/** A thread is one task from its first message on; it shows as waiting until its chat has loaded. */
export function threadTaskOf(thread: TaskThreadInfo, chat: ChatState | undefined, pending = 0): BotTask {
  const profile = chatProfile(thread.key)
  const base = chat ? taskOf(chat, pending, true) : null
  const done = !!thread.done
  if (base) return { ...base, profile, chatKey: thread.key, key: thread.key, title: thread.title, ts: thread.created, done }
  return { profile, chatKey: thread.key, key: thread.key, title: thread.title, done, state: done ? 'answered' : 'waiting', request: thread.title, from: '', answer: '',
    ts: thread.created, turn: [], asks: [], pending, questions: [] }
}

/** The task a bot's chat shows now, or null when the chat has no request yet (or isn't loaded). A thread's
 *  task (`whole`) runs from its first message, since the whole thread is one task. */
export function taskOf(chat: ChatState | undefined, pending = 0, whole = false): BotTask | null {
  if (!chat) return null
  // Chat snapshots are immutable. A different bot's progress must not rescan this transcript.
  const cache = whole ? threadResults : chatResults
  const saved = cache.get(chat)
  if (saved && saved.pending === pending) return saved.task
  const task = inspectTask(chat, pending, whole)
  if (task?.state !== 'working') cache.set(chat, { pending, task })
  return task
}

type Inspection = { pending: number; task: BotTask | null }
const threadResults = new WeakMap<ChatState, Inspection>()
const chatResults = new WeakMap<ChatState, Inspection>()
function inspectTask(chat: ChatState, pending: number, whole: boolean): BotTask | null {
  const items = chat.items
  const start = whole ? items.findIndex((it) => it.kind === 'user' || isTeammateRequest(it)) : requestIndex(items)
  const asks = items.filter((i): i is ApprovalItem => i.kind === 'approval' && i.status === 'open')
  if (start < 0 && !asks.length && !pending) return null
  const head = start >= 0 ? items[start] : undefined
  // A bot's own chat: the task is Owner's request up to the next teammate request. A thread is one task throughout.
  const end = whole || start < 0 ? items.length : requestEnd(items, start)
  const after = end < items.length
  const turn = start >= 0 ? items.slice(start, end) : items
  const answers = turn.filter((i) => i.kind === 'assistant' && !i.interim && !isSilent(i.text))
  const last = answers.at(-1)
  // A thread can hold several requests: only an error after the last one fails the task, and only when no answer
  // came after it (a hand-off to a misspelt teammate that the bot then sent again is not a failed task, KHA-75).
  const since = whole ? items.slice(Math.max(requestIndex(items), 0)) : turn
  const lastAt = (ok: (i: Item) => boolean) => { for (let n = since.length - 1; n >= 0; n--) if (ok(since[n])) return n; return -1 }
  const errorAt = lastAt((i) => i.kind === 'error')
  const answeredAt = lastAt((i) => i.kind === 'assistant' && !i.interim && !i.stopped && !isSilent(i.text))
  const error = errorAt > answeredAt ? since[errorAt] : undefined
  // Once a teammate's request came after it, the bot's work is for the teammate: Owner's task has ended. While the
  // bot waits for teammates it asked, the task is still working: "I asked them" is not the answer (KHA-76).
  const waitingOn = after ? [] : teammatesOut(turn)
  const status = after ? 'idle' : waitingOn.length && chat.status === 'idle' ? 'thinking' : chat.status
  const settled = !pending && !asks.length && status !== 'sending' && !WORKING.has(status) && !error
    && !(last?.kind === 'assistant' && last.stopped)
  // Questions count only in the answer that ends the chat: once Owner writes again, they are answered.
  const questions = settled && last?.kind === 'assistant' && turn.at(-1) === last ? questionsIn(last.text) : []
  const state: TaskState = pending || asks.some((a) => a.ask === 'approval') ? 'approval'
    : asks.length ? 'question'
      : status === 'sending' ? 'waiting'
        : WORKING.has(status) ? 'working'
          : error ? 'failed'
            : last?.kind === 'assistant' && last.stopped ? 'stopped'
              : questions.length ? 'question'
                : 'answered'
  return {
    profile: chatProfile(chat.profile),
    chatKey: chat.profile,
    key: `${chat.profile}:${head?.id ?? 'asks'}`,
    state,
    request: head?.kind === 'user' || head?.kind === 'incoming' ? head.text : '',
    from: head?.kind === 'incoming' ? head.from : '',
    answer: last?.kind === 'assistant' ? last.text : '',
    ts: head?.ts ?? last?.ts,
    turn,
    asks,
    pending,
    activity: state === 'working' ? (waitingOn.length && chat.status === 'idle' ? 'Waiting for teammates' : chat.activity) : undefined,
    live: state === 'working' ? (waitingOn.length && chat.status === 'idle' ? 'Waiting for teammates to answer…' : chat.liveLine || 'Working…') : undefined,
    startedAt: state === 'working' ? startOf(since, chat.sentAt) : undefined,
    progress: state === 'working' ? progressOf(chat.todos) : undefined,
    error: error?.kind === 'error' ? error.text : undefined,
    questions,
  }
}

/** When the running request started: Owner's (or a teammate's) last message, else when the app sent it. */
function startOf(items: Item[], sentAt?: number): number | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if ((it.kind === 'user' || it.kind === 'incoming') && it.ts) return it.ts
  }
  return sentAt ? sentAt / 1000 : undefined
}

/** "3 of 5" from the bot's own task list, only for a real multi-part job (as the chat's live steps: 3 or more). */
function progressOf(todos: ChatState['todos']): BotTask['progress'] {
  const list = (todos ?? []).filter((t) => !/cancel/.test(t.status))
  if (list.length < 3) return undefined
  return { done: list.filter((t) => /complete|done/.test(t.status)).length, total: list.length }
}

/** How long a bot has been on it: "12s", "4m", "1h 5m". */
export function elapsedText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`
}

/** The status at the right of a working row (live task status, KHA-91 follow-up): the bot's own progress through its
 *  task list and how long it has been working, "2 of 5 · 3m". The live line already says what it is doing, so the
 *  step is not repeated here. Empty when neither is known. */
export function workingStatus(task: Pick<BotTask, 'startedAt' | 'progress'>, now = Date.now() / 1000): string {
  const parts: string[] = []
  if (task.progress) parts.push(`${task.progress.done} of ${task.progress.total}`)
  if (task.startedAt) parts.push(elapsedText(now - task.startedAt))
  return parts.join(' · ')
}

/** Tasks in their groups (Needs you, Working, Waiting, Archived), newest first inside each; empty groups left out. */
export function groupTasks(tasks: BotTask[], archived: ReadonlySet<string> = new Set()): { section: TaskSection; tasks: BotTask[] }[] {
  return SECTION_ORDER
    .map((section) => ({
      section,
      tasks: tasks.filter((t) => taskSection(t.state, archived.has(t.key), t.done) === section).sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0)),
    }))
    .filter((g) => g.tasks.length > 0)
}

/** How many tasks wait for Owner to act (approve, answer), for the side column's badge. Answered ones don't count. */
export function needsYouCount(tasks: BotTask[]): number {
  // An ended thread, or one Owner chose not to answer (KHA-89), waits for nothing.
  return tasks.filter((t) => !t.done && (t.state === 'approval' || t.state === 'question')).length
}

/** "Don't answer" (KHA-89, Owner, 10 Dec 2026: "I want to have the option to not answer it or remove it in the
 *  threads section"): the open questions to skip, so the bot stops waiting. Nothing is dismissed on its own. */
export function questionsToSkip(task: Pick<BotTask, 'asks'>): string[] {
  return task.asks.filter((a) => a.ask === 'clarify' && a.status === 'open').map((a) => a.id)
}

/** Whether a row offers "Don't answer": it waits for Owner and isn't done already. */
export const canDismiss = (task: Pick<BotTask, 'state' | 'done'>) => !task.done && (task.state === 'approval' || task.state === 'question')

/** A request cut to one line for the list. */
export function taskTitle(task: Pick<BotTask, 'request' | 'answer'> & { title?: string }, max = 90): string {
  const text = (task.title || task.request || task.answer || 'Waiting for your OK').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

/** Choice n (1-based, from the number keys) of a question, or undefined. */
export function choiceAt(ask: Pick<ApprovalItem, 'choices'>, n: number): string | undefined {
  return Number.isInteger(n) && n >= 1 ? ask.choices[n - 1] : undefined
}

/** A..Z for the lettered answers of a question. */
export function choiceLetter(index: number): string {
  return String.fromCharCode(65 + (index % 26))
}

/**
 * Steps a denied approval stopped: Hermes still reports the tool call as finished, so the chat drew a tick for a
 * command that never ran. The step just before a denied approval is marked failed.
 */
export function markDeniedSteps<T extends Item>(items: T[]): T[] {
  const denied = new Set<number>()
  items.forEach((it, i) => {
    if (it.kind !== 'approval' || it.ask !== 'approval' || it.status !== 'denied') return
    for (let j = i - 1; j >= 0; j--) {
      const prev = items[j]
      if (prev.kind === 'tool') { denied.add(j); break }
      if (prev.kind === 'user' || prev.kind === 'assistant') break
    }
  })
  if (!denied.size) return items
  return items.map((it, i) => (denied.has(i) && it.kind === 'tool' ? { ...it, status: 'error' as const } : it))
}

const TASK_VERB = /^(?:please\s+|can you\s+|could you\s+|i need you to\s+)?(?:build|make|create|write|draft|plan|research|find|compare|design|book|organi[sz]e|prepare|fix|set up|analy[sz]e|summari[sz]e|translate|generate|look into|figure out|work out|review|edit|rewrite|code|develop|investigate|collect|gather|track|monitor)\b/i

/**
 * Whether a request from the Threads page start box gets a thread of its own, or goes to the bot's chat. Owner,
 * 9 Dec 2026: "not every single command should open a thread". A quick question or command ("turn the lights off",
 * "what's on my calendar?") goes to the chat; a piece of work ("find me a hotel in Riga for the weekend", anything of
 * several lines or a dozen words) gets a thread. The strip under the box can switch it while it waits to go.
 */
export function wantsThread(text: string): boolean {
  const value = text.trim()
  if (value.split(/\n+/).filter((l) => l.trim()).length > 1) return true
  const words = value.split(/\s+/).filter(Boolean).length
  if (words >= 12) return true
  return words >= 4 && TASK_VERB.test(value)
}

/** Words on a Hermes permission's answers (running a command, reading files). */
export function permissionLabel(choice: string): string {
  return choice === 'once' ? 'Allow once' : choice === 'session' ? 'Allow in this chat' : choice === 'always' ? 'Always allow' : choice === 'deny' ? 'Deny' : choice
}

/**
 * The answers to a hub "Needs your OK" (an email to send, a payment, a delete), worded for what it does
 * (Owner, 9 Dec 2026: "if it's an email waiting for approval to be sent then it should be smart enough to know").
 */
export function actionChoices(kind: 'send' | 'buy' | 'delete' | 'other', wider: ('session' | 'always')[] = []): { choice: 'once' | 'session' | 'always' | 'deny'; label: string }[] {
  const yes = kind === 'send' ? 'Send it' : kind === 'buy' ? 'Pay' : kind === 'delete' ? 'Delete it' : 'Approve'
  const no = kind === 'send' ? "Don't send" : kind === 'buy' ? "Don't pay" : kind === 'delete' ? 'Keep it' : 'Deny'
  return [{ choice: 'once', label: yes }, ...wider.map((choice) => ({ choice, label: permissionLabel(choice) })), { choice: 'deny', label: no }]
}
