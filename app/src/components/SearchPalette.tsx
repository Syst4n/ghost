import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Clock, FileText, Plug, Search, Settings, Sparkles, Workflow as WorkflowIcon, X } from 'lucide-react'
import { ownWhen, sayWhen } from '../lib/routinesPage'
import { openWorkflow } from '../lib/workflowNav'
import { loadOlderHistory, useGroove } from '../lib/store'
import { plain, previewOf } from '../lib/chat'
import { Avatar } from './Avatar'
import { hub } from '../lib/hub'
import { revealWholeChat } from '../lib/chatWindow'
import { usePhoneLayout } from '../lib/phoneLayout'
import { usePhoneBackDismiss } from '../lib/phoneBack'
import type { Bot } from '../types'
import { openMessageHit, useMessageSearch, type MessageHit } from '../lib/messageSearch'
import { isThreadKey, profileOf, threadIdOf } from '../lib/threads'

type Hit =
  | { kind: 'bot'; id: string; bot: Bot; sub: string }
  | { kind: 'chat'; id: string; bot: Bot; sub: string; itemId: string; remote?: MessageHit }
  | { kind: 'page'; id: string; page: 'routines' | 'skills' | 'connectors' | 'settings'; label: string; sub: string }
  | { kind: 'file'; id: string; label: string; sub: string; url: string }
  | { kind: 'routine'; id: string; label: string; sub: string; bot: Bot }
  | { kind: 'workflow'; id: string; label: string; sub: string; wf: string }

const FILTERS = ['All', 'Messages', 'Bots', 'Files', 'Routines'] as const
type Filter = typeof FILTERS[number]

export function openFindInChat(profile?: string) {
  // Focus in the tap handler so Safari can open the software keyboard.
  flushSync(() => useGroove.getState().set({ searchOpen: true, searchProfile: profile }))
  document.getElementById('groove-search-input')?.focus({ preventScroll: true })
}

export function openHomeSearch() {
  openFindInChat()
}

const PAGES = [
  { page: 'routines' as const, label: 'Routines', sub: 'What your bots do on a schedule' },
  { page: 'settings' as const, label: 'Settings', sub: 'Name, groups, computer, model sources, updates' },
  { page: 'connectors' as const, label: 'Connectors', sub: 'Gmail, Notion, MCP servers, tool groups' },
  { page: 'skills' as const, label: 'Skills', sub: 'Shared SKILL.md instructions every bot can use' },
]

function snippet(text: string, term: string): string {
  const t = plain(text)
  const at = t.toLowerCase().indexOf(term)
  if (at < 0) return t.slice(0, 110)
  const start = Math.max(0, at - 30)
  return (start ? '…' : '') + t.slice(start, start + 120)
}

/** Centered search like the reference: Bots, Chats and Settings in one list, keyboard driven. */
export function SearchPalette() {
  const reduceMotion = useReducedMotion()
  const open = useGroove((s) => s.searchOpen)
  const searchProfile = useGroove((s) => s.searchProfile)
  const bots = useGroove((s) => s.bots)
  const sections = useGroove((s) => s.sections)
  const chats = useGroove((s) => s.chats)
  const library = useGroove((s) => s.library)
  const routines = useGroove((s) => s.routines)
  const phone = usePhoneLayout()
  const set = useGroove((s) => s.set)
  const openBot = useGroove((s) => s.openBot)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('All')
  const [filesLoading, setFilesLoading] = useState(false)
  const [index, setIndex] = useState(0)
  // Workflows live on the hub, not in the store: read their names each time search opens.
  const [workflows, setWorkflows] = useState<{ id: string; name: string; active: boolean }[]>([])
  useEffect(() => {
    if (!open || searchProfile) return
    let current = true
    hub.rest<{ workflows: { id: string; name: string; active: boolean }[] }>('/api/workflows')
      .then((d) => current && setWorkflows(d.workflows ?? [])).catch(() => undefined)
    return () => { current = false }
  }, [open, searchProfile])
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (open) {
      setQ('')
      setIndex(0)
      setFilter(searchProfile ? 'Messages' : 'All')
      input.current?.focus({ preventScroll: true })
    }
  }, [open, searchProfile])

  const term = q.trim().toLowerCase()
  const shouldLoadFiles = filter === 'Files' || term.length >= 2
  const visible = useMemo(() => {
    const sectionOrder = (bot: Bot) => {
      const index = sections.indexOf(bot.section ?? '')
      return index < 0 ? sections.length : index
    }
    return bots.filter((bot) => !bot.hidden).sort((a, b) =>
      Number(b.featured) - Number(a.featured) ||
      (phone ? sectionOrder(a) - sectionOrder(b) || (a.order || 99) - (b.order || 99) : 0),
    )
  }, [bots, sections, phone])
  useEffect(() => {
    if (!open || !phone || !shouldLoadFiles || searchProfile) return
    const { loadLibrary, library } = useGroove.getState()
    const missing = visible.filter((bot) => !library[bot.profile])
    if (missing.length === 0) return
    let current = true
    setFilesLoading(true)
    void Promise.allSettled(missing.map((bot) => loadLibrary(bot.profile))).finally(() => current && setFilesLoading(false))
    return () => {
      current = false
      setFilesLoading(false)
    }
  }, [open, phone, shouldLoadFiles, visible, searchProfile])

  // KHA-102: the hub searches every bot's chat and threads; without it, fall back to the loaded messages.
  const remote = useMessageSearch(open, term, searchProfile ? profileOf(searchProfile) : undefined)
  // Chats load in pages: the local fallback brings in the rest of each open chat once, so older messages match too.
  const searching = term.length >= 2 && remote.failed
  useEffect(() => {
    if (!open || !searching) return
    for (const b of visible) if (!searchProfile || b.profile === searchProfile) void loadOlderHistory(b.profile, true)
  }, [open, searching, visible, searchProfile])

  const groups = useMemo(() => {
    const botHits: Hit[] = visible
      .filter((b) => !term || `${b.name} ${b.role}`.toLowerCase().includes(term))
      .map((b) => ({ kind: 'bot', id: `b:${b.profile}`, bot: b, sub: previewOf(chats[b.profile]) ?? (b.preview ? plain(b.preview) : b.role) }))
    const chatHits: Hit[] = []
    if (term.length >= 2 && remote.hits) {
      const inThread = searchProfile && isThreadKey(searchProfile) ? threadIdOf(searchProfile) : undefined
      for (const hit of remote.hits) {
        const bot = visible.find((b) => b.profile === hit.profile)
        if (!bot || (searchProfile && (inThread ? hit.threadId !== inThread : !!hit.threadId))) continue
        chatHits.push({ kind: 'chat', id: `m:${hit.profile}:${hit.sessionId}:${hit.ts}`, bot, itemId: '', remote: hit,
          sub: hit.threadId ? `${hit.threadTitle || 'Thread'} · ${hit.snippet}` : hit.snippet })
      }
    } else if (term.length >= 2 && remote.failed) {
      for (const b of visible) {
        if (searchProfile && b.profile !== searchProfile) continue
        const items = chats[b.profile]?.items ?? []
        for (let i = items.length - 1; i >= 0 && chatHits.length < 30; i--) {
          const it = items[i]
          if ((it.kind === 'assistant' || it.kind === 'user' || it.kind === 'incoming') && it.text.toLowerCase().includes(term)) {
            chatHits.push({ kind: 'chat', id: `c:${it.id}`, bot: b, sub: snippet(it.text, term), itemId: it.id })
          }
        }
      }
    }
    const pageHits: Hit[] = PAGES.filter((p) => !term || `${p.label} ${p.sub}`.toLowerCase().includes(term)).map((p) => ({ kind: 'page', id: `p:${p.page}`, ...p }))
    const fileHits: Hit[] = phone && (term || filter === 'Files') ? visible.flatMap((bot) => (library[bot.profile] ?? [])
      .filter((file) => file.name.toLowerCase().includes(term))
      .map((file) => ({ kind: 'file', id: `f:${bot.profile}:${file.id}`, label: file.name, sub: bot.name, url: file.url }))) : []
    const routineHits: Hit[] = phone && (term || filter === 'Routines') ? visible.flatMap((bot) => (routines[bot.profile] ?? [])
      .filter((routine) => `${routine.name} ${bot.name}`.toLowerCase().includes(term))
      .map((routine) => ({ kind: 'routine', id: `r:${bot.profile}:${routine.id}`, label: routine.name, sub: sayWhen(ownWhen(routine).when), bot }))) : []
    // Workflows left the app on 19 Dec 2026 (they get an app of their own), so search no longer lists them.
    const workflowsShown = false
    const workflowHits: Hit[] = workflowsShown && term ? workflows.filter((w) => w.name.toLowerCase().includes(term))
      .map((w) => ({ kind: 'workflow', id: `w:${w.id}`, label: w.name, sub: w.active ? 'Workflow · On' : 'Workflow · Paused', wf: w.id })) : []
    const categories: [string, Hit[]][] = [
      ['Bots', botHits],
      [phone ? 'Messages' : 'Chats', chatHits],
      ['Files', fileHits],
      ['Routines', routineHits],
      ['Workflows', workflowHits],
      ['Settings', phone && !term ? [] : pageHits],
    ]
    return categories.filter(([label, hits]) => hits.length &&
      (searchProfile ? label === (phone ? 'Messages' : 'Chats') : (!phone || filter === 'All' || filter === label)))
  }, [visible, chats, library, routines, workflows, term, phone, filter, searchProfile, remote.hits, remote.failed])
  const flat = groups.flatMap(([, h]) => h)

  useEffect(() => setIndex(0), [term, filter])
  useEffect(() => {
    if (!phone) list.current?.querySelector<HTMLElement>(`[data-i="${index}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [index, phone])

  const close = (returnFocus = true) => {
    input.current?.blur()
    set({ searchOpen: false, searchProfile: undefined })
    if (returnFocus && phone) requestAnimationFrame(() => document.getElementById('groove-home-search')?.focus({ preventScroll: true }))
  }
  usePhoneBackDismiss(open, close)
  const choose = (h: Hit | undefined) => {
    if (!h) return
    close(false)
    if (h.kind === 'page') set({ page: h.page })
    else if (h.kind === 'workflow') { openWorkflow(h.wf); set({ page: 'workflows' }) }
    else if (h.kind === 'file') window.open(hub.media(h.url), '_blank', 'noopener')
    else if (h.kind === 'chat' && h.remote) void openMessageHit(h.remote)
    else if (h.kind === 'routine') {
      void openBot(h.bot.profile)
      set({ panelOpen: true, panel: 'activity', phoneDetail: 'routines' })
    } else {
      void openBot(h.bot.profile)
      if (h.kind === 'chat') {
        const show = (retried: boolean) => {
          const el = document.querySelector<HTMLElement>(`[data-item="${h.itemId}"]`)
          if (el) {
            el.scrollIntoView({ block: 'center' })
            el.classList.add('flash')
            setTimeout(() => el.classList.remove('flash'), 1200)
          } else if (!retried) {
            // An older message than the chat shows right now: show the whole chat, then look again.
            revealWholeChat(h.bot.profile)
            requestAnimationFrame(() => requestAnimationFrame(() => show(true)))
          }
        }
        setTimeout(() => show(false), 120)
      }
    }
  }

  let n = -1
  return (
    // In a portal on <body>: inside the app shell the search sat off-centre (Owner, 2026-11-21); now it centres on the window.
    createPortal(<AnimatePresence>
      {open && (
        <motion.div className="palette-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={phone ? { duration: reduceMotion ? 0 : 0.18, ease: [0.65, 0, 0.35, 1] } : { duration: 0.08 }}
          onMouseDown={(e) => e.target === e.currentTarget && close()}>
          <div className="palette" role="dialog" aria-modal="true" aria-label="Search">
            {phone && !searchProfile && (
              <div className="palette-filters" aria-label="Filter search">
                {FILTERS.map((name) => (
                  <button key={name} type="button" aria-pressed={filter === name}
                    onPointerDown={(event) => {
                      if (document.activeElement === input.current) event.preventDefault()
                    }} onClick={() => setFilter(name)}>{name}</button>
                ))}
              </div>
            )}
            <div className="palette-dock">
              <motion.div className="palette-input glass"
                initial={phone && !reduceMotion ? { scaleX: 0.92, y: 6, opacity: 0.55 } : false}
                animate={{ scaleX: 1, y: 0, opacity: 1 }}
                exit={phone && !reduceMotion ? { scaleX: 0.95, y: 5, opacity: 0 } : undefined}
                transition={{ duration: reduceMotion ? 0 : 0.19, ease: [0.22, 1, 0.36, 1] }}>
                <Search size={20} />
                <input
                  ref={input}
                  id="groove-search-input"
                  value={q}
                  aria-label="Search"
                  enterKeyHint="search"
                  type="search"
                  autoComplete="off"
                  placeholder={searchProfile ? 'Find in Chat' : phone ? 'Search' : 'Search Bots, Chats, Workflows, Settings...'}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') (e.preventDefault(), setIndex((i) => Math.min(flat.length - 1, i + 1)))
                    else if (e.key === 'ArrowUp') (e.preventDefault(), setIndex((i) => Math.max(0, i - 1)))
                    else if (e.key === 'Enter') (e.preventDefault(), choose(flat[index]))
                    else if (e.key === 'Escape') (e.preventDefault(), close())
                  }}
                />
              </motion.div>
              {phone && <motion.button className="palette-close glass" aria-label="Close search" onClick={() => close()}
                initial={reduceMotion ? false : { x: 8, opacity: 0, scale: 0.78 }}
                animate={{ x: 0, opacity: 1, scale: 1 }}
                exit={{ x: 6, opacity: 0, scale: 0.84 }}
                transition={{ duration: reduceMotion ? 0 : 0.19, ease: [0.22, 1, 0.36, 1] }}><X size={23} strokeWidth={1.8} /></motion.button>}
            </div>
            <motion.div className="palette-list scroll" ref={list}
              initial={phone && !reduceMotion ? { opacity: 0, y: 14 } : false} animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1], delay: 0.03 }}>
              {groups.map(([label, hits]) => (
                <div key={label}>
                  {!phone && <div className="palette-label">{label}</div>}
                  {hits.map((h) => {
                    n++
                    const i = n
                    return (
                      <button key={h.id} data-i={i} className={`palette-item${i === index ? ' on' : ''}`} onMouseMove={() => !phone && index !== i && setIndex(i)} onClick={() => choose(h)}>
                        <span className="palette-icon">
                          {h.kind === 'page' ? (
                            h.page === 'settings' ? <Settings size={18} /> : h.page === 'connectors' ? <Plug size={18} /> : <Sparkles size={18} />
                          ) : h.kind === 'file' ? <FileText size={20} /> : h.kind === 'routine' ? <Clock size={20} /> : h.kind === 'workflow' ? <WorkflowIcon size={20} /> : (
                            <Avatar bot={h.bot} size={34} />
                          )}
                        </span>
                        <span className="palette-text">
                          <span className="palette-title">{'label' in h ? h.label : h.bot.name}</span>
                          {(!phone || h.kind !== 'bot') && <span className="palette-sub">{h.sub}</span>}
                        </span>
                        {phone && h.kind === 'bot' && <span className="palette-kind">Bot</span>}
                      </button>
                    )
                  })}
                </div>
              ))}
              {!flat.length && <div className="empty-note">{filesLoading ? 'Loading files…' : term.length >= 2 && !remote.hits && !remote.failed ? 'Searching…' : term ? `Nothing matches “${q}”.` : filter === 'Messages' ? 'Type to search messages.' : `No ${filter === 'All' ? 'results' : filter.toLowerCase()} yet.`}</div>}
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>, document.body)
  )
}
