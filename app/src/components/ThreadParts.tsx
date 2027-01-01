/**
 * Threads as sub-chats of a bot's chat (KHA-74, Owner 9 Dec 2026). The bot's chat shows each thread where it began,
 * as a card you open; an open thread fills the chat with its own messages and message box, under a bar with its
 * title, its actions (Rename, Archive, Delete) and Close (back to the bot's chat). Replaces the tab row that
 * floated over the chat. A right-click on a card or the bar opens the same actions.
 */
import { useEffect, useState } from 'react'
import { Archive, ArchiveRestore, CircleCheck, ChevronLeft, ChevronRight, MessagesSquare, MoreHorizontal, Pencil, RotateCcw, Trash2, X } from 'lucide-react'
import { ask } from '../lib/ask'
import { openContextMenu, openMenuUnder, type MenuItem } from '../lib/contextMenu'
import { usePhoneLayout } from '../lib/phoneLayout'
import { useGroove } from '../lib/store'
import { warmThreads } from '../lib/warmThreads'
import { plain } from '../lib/chat'
import { threadKey, useThreads, type Thread } from '../lib/threads'
import { taskStatusText, threadTaskOf } from '../lib/tasks'
import { TaskIcon } from './TaskIcon'
import { Avatar } from './Avatar'
import type { Bot } from '../types'

/** Opens a thread in the bot's chat, or goes back to the bot's own chat (key = the profile). */
export function openThreadTab(profile: string, key: string) {
  useGroove.getState().set({ chatTab: { ...useGroove.getState().chatTab, [profile]: key } })
}

/** Starts a thread with a bot and opens it in the bot's chat (named from its first message). */
export async function newThreadWith(profile: string) {
  const state = useGroove.getState()
  try {
    const key = await useThreads.getState().create(profile, 'New thread')
    openThreadTab(profile, key)
    state.set({ page: 'chat', mobileView: 'chat' })
    void state.openBot(profile)
  } catch (e) {
    state.say(`No new thread: ${(e as Error).message}`)
  }
}

function useThreadTask(profile: string, thread: Thread) {
  const key = threadKey(profile, thread.id)
  const chat = useGroove((s) => s.chats[key])
  useEffect(() => { if (!thread.done && !thread.archived && !useGroove.getState().chats[key]) warmThreads([key]) }, [key, thread.done, thread.archived])
  return { key, chat, task: threadTaskOf({ key, title: thread.title, created: thread.created, done: thread.done }, chat) }
}

const BUSY = new Set(['sending', 'thinking', 'streaming'])

/** "End thread" (Owner, 9 Dec 2026): the work is finished. Stops the bot if it is still on it, then marks the thread
 *  done on the hub, so every app lists it under Done. Writing in it again opens it again. */
export async function endThread(profile: string, id: string, done = true) {
  const state = useGroove.getState()
  const key = threadKey(profile, id)
  try {
    if (done && BUSY.has(state.chats[key]?.status ?? 'idle')) await state.stop(key)
    await useThreads.getState().update(profile, id, { done })
  } catch (e) {
    state.say(`Thread not ${done ? 'ended' : 'reopened'}: ${(e as Error).message}`)
  }
}

/** Deletes a thread after Owner confirms it; closes it first when it is open in the bot's chat. */
export async function deleteThread(bot: Pick<Bot, 'profile' | 'name'>, thread: Pick<Thread, 'id' | 'title'>) {
  const state = useGroove.getState()
  const key = threadKey(bot.profile, thread.id)
  try {
    const yes = await ask(`Delete the thread "${thread.title}"? Its messages go from ${bot.name}'s chat and from Threads.`, { confirm: 'Delete', danger: true })
    if (!yes) return false
    if (state.chatTab[bot.profile] === key) openThreadTab(bot.profile, bot.profile)
    await useThreads.getState().remove(bot.profile, thread.id)
    return true
  } catch (e) {
    state.say(`Thread not deleted: ${(e as Error).message}`)
    return false
  }
}

/** The thread's card in the bot's chat: its state, title, how many messages and the latest answer. */
export function ThreadCard({ bot, thread }: { bot: Bot; thread: Thread }) {
  const { key, chat, task } = useThreadTask(bot.profile, thread)
  const messages = chat?.items.filter((i) => i.kind === 'user' || (i.kind === 'assistant' && !i.interim && !i.streaming)).length ?? 0
  const answer = task.answer ? plain(task.answer) : ''
  const phone = usePhoneLayout()
  return (
    <div className="thread-card-row" onContextMenu={(e) => { if (!phone) openContextMenu(e, threadActions(bot, thread, false)) }}>
      <button type="button" className="thread-card" onClick={() => openThreadTab(bot.profile, key)} aria-label={`Open thread: ${thread.title}`}>
        <span className="thread-card-top">
          <MessagesSquare size={14} aria-hidden />
          <span className="thread-card-kind">Thread</span>
          <span className="thread-card-state"><TaskIcon state={task.state} size={13} /> {taskStatusText(task)}</span>
        </span>
        <span className="thread-card-title">{thread.title}</span>
        {answer && <span className="thread-card-answer">{answer}</span>}
        <span className="thread-card-foot">
          {messages ? `${messages} ${messages === 1 ? 'message' : 'messages'}` : 'Open'} <ChevronRight size={13} aria-hidden />
        </span>
      </button>
    </div>
  )
}

/** What you can do with a thread, for its ⋯ button and a right-click on its card or bar. */
function threadActions(bot: Bot, thread: Thread, isOpen: boolean, rename?: () => void): MenuItem[] {
  const key = threadKey(bot.profile, thread.id)
  const { update } = useThreads.getState()
  const say = useGroove.getState().say
  const close = () => openThreadTab(bot.profile, bot.profile)
  return [
    isOpen ? { id: 'close', label: 'Close thread', icon: X, run: close }
      : { id: 'open', label: 'Open thread', icon: MessagesSquare, run: () => openThreadTab(bot.profile, key) },
    ...(rename ? [{ id: 'rename', label: 'Rename', icon: Pencil, run: rename }] : []),
    thread.done ? { id: 'reopen', label: 'Reopen thread', icon: RotateCcw, run: () => void endThread(bot.profile, thread.id, false) }
      : { id: 'end', label: 'End thread', icon: CircleCheck, run: () => void endThread(bot.profile, thread.id) },
    { id: 'archive', label: thread.archived ? 'Unarchive' : 'Archive', icon: thread.archived ? ArchiveRestore : Archive, divider: true,
      run: () => {
        if (!thread.archived && isOpen) close()
        void update(bot.profile, thread.id, { archived: !thread.archived })
          .catch((e: Error) => say(`Thread not ${thread.archived ? 'restored' : 'archived'}: ${e.message}`))
      } },
    { id: 'delete', label: 'Delete thread', icon: Trash2, danger: true, run: () => void deleteThread(bot, thread) },
  ]
}

/** The bar over an open thread (KHA-75): back, then "bot / title" as one left-aligned breadcrumb (the bot's name
 *  and the back arrow both return to its chat; double-click the title to rename), then the thread's actions. Esc
 *  closes the thread. */
export function ThreadBar({ bot, thread }: { bot: Bot; thread: Thread }) {
  const { task } = useThreadTask(bot.profile, thread)
  const update = useThreads((s) => s.update)
  const say = useGroove((s) => s.say)
  const phone = usePhoneLayout()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(thread.title)
  const close = () => openThreadTab(bot.profile, bot.profile)
  const rename = () => { setName(thread.title); setEditing(true) }
  const save = () => {
    setEditing(false)
    const title = name.trim()
    if (title && title !== thread.title) void update(bot.profile, thread.id, { title }).catch((e: Error) => say(`Not renamed: ${e.message}`))
  }
  const actions = () => threadActions(bot, thread, true, rename)
  return (
    <div className="thread-bar glass no-drag" role="toolbar" aria-label={`Thread: ${thread.title}`}
      onContextMenu={(e) => { if (!phone && !editing) openContextMenu(e, actions()) }}
      onKeyDown={(e) => { if (e.key === 'Escape' && !editing) close() }}>
      <button className="thread-bar-btn icon" onClick={close} aria-label={`Back to ${bot.name}'s chat`} title={`Back to ${bot.name}'s chat`}>
        <ChevronLeft size={17} />
      </button>
      <div className="thread-bar-crumbs">
        <button className="thread-bar-bot" onClick={close} title={`Back to ${bot.name}'s chat`}>
          <Avatar bot={bot} size={18} rest /> <span>{bot.name}</span>
        </button>
        <span className="thread-bar-sep" aria-hidden>/</span>
        {editing ? (
          <input className="thread-bar-input" value={name} autoFocus aria-label="Thread name" onChange={(e) => setName(e.target.value)}
            onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { e.stopPropagation(); setEditing(false) } }} />
        ) : (
          <span className="thread-bar-title" title={`${thread.title} (double-click to rename)`} onDoubleClick={rename}>
            <TaskIcon state={task.state} size={13} /> <span>{thread.title}</span>
          </span>
        )}
      </div>
      <button className="thread-bar-btn icon" onClick={(e) => openMenuUnder(e.currentTarget, actions())} aria-label="Thread actions">
        <MoreHorizontal size={16} />
      </button>
    </div>
  )
}
