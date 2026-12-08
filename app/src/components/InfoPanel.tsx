import { copyText } from '../lib/nativeActions'
import { ShowMore, useShowMore } from './ShowMore'
import { Activity as ReactActivity, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { subscribeUploadTypes, uploadType, uploadTypesVersion } from '../lib/uploadTypes'
import { BotAbilities } from './BotAbilities'
import { AnimatePresence, motion } from 'motion/react'
import { Camera, ChevronLeft, ChevronRight, Clock, Copy, FileText, FolderOpen, Monitor, MoreHorizontal, Pencil, Plug, Sparkles, Star, X } from 'lucide-react'
import { hub, computerWord } from '../lib/hub'
import { useGroove } from '../lib/store'
import { Avatar, accentVars } from './Avatar'
import { ModelPicker } from './ModelPicker'
import { Dialog } from './NewBotDialog'
import { describeWhen, WHEN_HELP, WHEN_PICKS, type RoutineDraft } from '../lib/routines'
import type { Bot, Item, LibraryItem, Routine } from '../types'
import { openFile } from './FileCard'
import { baseName, fileKind, filesInText, fileSubtitle, mimeOf, pageFileTitle } from '../lib/files'
import { usePhoneLayout } from '../lib/phoneLayout'
import { usePhoneBackDismiss } from '../lib/phoneBack'
import { openExternal } from '../lib/open'
import { SiteIcon, webUrl } from './Cards'
import { DocIcon } from './DocIcon'
import { CHAT_ACCENTS, COLORS, SHAPES } from '../lib/avatarShapes'
import { ask } from '../lib/ask'

function SectionLabel({ children, action }: { children: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="panel-label">
      <span>{children}</span>
      {action && (
        <button className="panel-label-action" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  )
}

function Activity({ bot }: { bot: Bot }) {
  const profile = bot.profile
  const routines = useGroove((s) => s.routines[profile])
  const health = useGroove((s) => s.health)
  const conn = useGroove((s) => s.connectors[profile])
  const set = useGroove((s) => s.set)
  const muted = useGroove((s) => !!s.muted[profile])
  const [hideSuggested, setHideSuggested] = useState(false)

  useEffect(() => {
    const s = useGroove.getState()
    void s.loadRoutines(profile)
    void s.loadConnectors(profile)
  }, [profile])

  const suggest = (text: string) => {
    const s = useGroove.getState()
    s.set({ drafts: { ...s.drafts, [profile]: text } })
    window.dispatchEvent(new CustomEvent('groove:draft', { detail: { profile, text } }))
  }
  const link = health?.hermes.links.find((l) => l.profile === profile)
  const gpu = health?.gpu
  const enabled = [
    ...(conn?.connectors ?? []).filter((item) => item.enabled),
    ...(conn?.hosted ?? []).filter((item) => item.connected && item.enabled),
    ...(conn?.plugins ?? []).filter((item) => item.enabled && item.user),
  ]
  const connectorNames = [...new Set(enabled.map((item) => item.name))]

  return (
    <>
      <AnimatePresence initial={false}>
        {!hideSuggested && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }} style={{ overflow: 'hidden' }}>
            <SectionLabel action={{ label: 'Hide', onClick: () => setHideSuggested(true) }}>Suggested</SectionLabel>
            <button className="card card-row" onClick={() => suggest('Create a routine that ')}>
              <Clock size={16} />
              <span className="card-row-title">Create a routine</span>
              <ChevronRight size={15} className="card-row-chev" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {routines && routines.length > 0 && (
        <>
          <SectionLabel>Routines</SectionLabel>
          <RoutineList profile={profile} />
        </>
      )}

      <SectionLabel>Computer</SectionLabel>
      <div className="card computer-row">
        <div className="list-text">
          <div className="list-title">{health?.hostname ?? "Bot's computer"}</div>
          <div className="list-sub">
            {link?.state === 'connected' ? 'Connected' : link?.state === 'error' ? 'Hermes not reachable' : hub.demo ? 'Demo data' : 'Asleep'}
            {gpu?.name ? ` · ${gpu.name.replace(/NVIDIA GeForce /, '')}` : ''}
          </div>
        </div>
        <div className="computer-mini">
          <Monitor size={18} />
        </div>
      </div>
      {gpu?.vramTotalMiB ? (
        <div className="vram">
          <div className="vram-bar">
            <motion.span initial={false} animate={{ width: `${Math.round(((gpu.vramUsedMiB ?? 0) / gpu.vramTotalMiB) * 100)}%` }} transition={{ duration: 0.6, ease: [0.2, 0, 0, 1] }} />
          </div>
          <span>
            VRAM {((gpu.vramUsedMiB ?? 0) / 1024).toFixed(1)} / {(gpu.vramTotalMiB / 1024).toFixed(1)} GB
          </span>
        </div>
      ) : null}

      <SectionLabel>Voice chat</SectionLabel>
      <div className="card voice-card">
        <div className="voice-row">
          <span>Dictation</span>
          <span className="voice-value">Whisper on this {computerWord()}</span>
        </div>
        <div className="voice-row">
          <span>Language</span>
          <span className="voice-value">Auto-detect</span>
        </div>
      </div>

      <SectionLabel>Notifications</SectionLabel>
      <div className="card voice-card">
        <div className="voice-row">
          <span>Notify me when {bot.name} replies</span>
          <button className="switch" role="switch" aria-checked={!muted} aria-label={`Notifications from ${bot.name}`}
            onClick={() => void useGroove.getState().setMuted(bot.profile, !muted)} />
        </div>
      </div>

      {/* Shape and colour, like the iPhone's Edit Bot, with all 22 colours (aqua and the rest added 8 Dec 2026).
          Saves at once. A bot with a photo keeps it; the shape and colour show where the photo can't. */}
      <SectionLabel>Look</SectionLabel>
      <div className="card bot-look-card">
        {bot.avatar && <p className="bot-look-note">{bot.name} has a photo. The shape and colour show where the photo can't.</p>}
        <div className="bot-look-shapes" role="group" aria-label="Shape">
          {SHAPES.map((s) => (
            <button key={s} className={`shape-pick${bot.shape === s ? ' on' : ''}`} aria-label={`Shape ${s}`} aria-pressed={bot.shape === s}
              onClick={() => bot.shape !== s && void useGroove.getState().updateBot(bot.profile, { shape: s }).catch((e: Error) => useGroove.getState().say(e.message))}>
              <Avatar bot={{ color: bot.color, shape: s, avatar: null, name: '' }} size={26} rest />
            </button>
          ))}
        </div>
        <div className="bot-look-colors" role="group" aria-label="Colour">
          {COLORS.map((c) => (
            <button key={c} className={`color-pick${bot.color.toLowerCase() === c.toLowerCase() ? ' on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`}
              aria-pressed={bot.color.toLowerCase() === c.toLowerCase()}
              onClick={() => bot.color !== c && void useGroove.getState().updateBot(bot.profile, { color: c }).catch((e: Error) => useGroove.getState().say(e.message))} />
          ))}
        </div>
      </div>

      {/* Chat color: your bubbles and the send button. Auto follows the avatar (Owner, 2026-11-21). Saves at once. */}
      <SectionLabel>Chat color</SectionLabel>
      <div className="card accent-card">
        {[null, ...CHAT_ACCENTS].map((c) => (
          <button key={c ?? 'auto'} className={`accent-dot${(bot.chatAccent ?? null) === c ? ' on' : ''}`}
            style={{ background: c ?? accentVars({ ...bot, chatAccent: null })['--accent-bubble'] }}
            aria-label={c ? `Chat color ${c}` : 'Chat color Auto, follows the avatar'}
            onClick={() => void useGroove.getState().updateBot(bot.profile, { chatAccent: c })}>
            {!c && 'Auto'}
          </button>
        ))}
      </div>

      <SectionLabel>Model</SectionLabel>
      <ModelPicker bot={bot} />

      <SectionLabel action={{ label: 'Manage', onClick: () => set({ page: 'connectors' }) }}>Connectors</SectionLabel>
      <button className="card card-row" onClick={() => set({ page: 'connectors' })}>
        <Plug size={16} />
        <span className="card-row-title">{connectorNames.length ? connectorNames.slice(0, 3).join(', ') + (connectorNames.length > 3 ? ` +${connectorNames.length - 3}` : '') : 'Manage connectors'}</span>
        <ChevronRight size={15} className="card-row-chev" />
      </button>
      <button className="card card-row" onClick={() => set({ page: 'skills' })} style={{ marginTop: 8 }}>
        <Sparkles size={16} />
        <span className="card-row-title">Skills</span>
        <ChevronRight size={15} className="card-row-chev" />
      </button>
    </>
  )
}

const IMG_MD = /!\[[^\]]*\]\(([^)\s]+)\)/g
const LINK = /https?:\/\/[^\s)>\]"']+/g
const NAMED_LINK = /(?<!!)\[([^\]\r\n]+)\]\((https?:\/\/[^\s)]+)\)/g
function fromTranscript(items: Item[]): LibraryItem[] {
  const out: LibraryItem[] = []
  const seen = new Set<string>()
  const add = (i: LibraryItem) => !seen.has(i.url) && (seen.add(i.url), out.push(i))
  const addLinks = (text: string, ts: number | undefined) => {
    const labels = new Map(Array.from(text.matchAll(NAMED_LINK), (m) => [m[2], m[1]]))
    for (const match of text.matchAll(LINK)) {
      const href = match[0].replace(/[.,;:!?]+$/, '')
      const url = webUrl(href)
      if (url) add({ id: href, name: labels.get(href) ?? url.hostname.replace(/^www\./, ''), mime: 'text/uri-list', url: href, ts, source: 'link' })
    }
  }
  for (const it of items) {
    if (it.kind === 'user') {
      for (const f of it.attachments ?? []) add({ id: f.id, name: f.name, mime: f.mime, url: f.url, ts: it.ts, source: 'sent' })
      addLinks(it.text, it.ts)
      continue
    }
    if (it.kind !== 'assistant' && it.kind !== 'incoming') continue
    const images = Array.from(it.text.matchAll(IMG_MD), (match) => match[1])
    if (it.kind === 'assistant' && it.image) images.push(it.image)
    for (const image of images) {
      add({ id: image, name: baseName(image.split(/[?#]/, 1)[0]) || 'Image', mime: 'image/*', url: /^https?:/.test(image) ? image : hub.localFile(image), ts: it.ts, source: 'made' })
    }
    for (const path of filesInText(it.text)) {
      const name = baseName(path)
      add({ id: path, name, mime: mimeOf(name), url: hub.localFile(path), ts: it.ts, source: 'made' })
    }
    addLinks(it.text, it.ts)
  }
  return out.reverse()
}

type LibFilter = 'all' | 'tools' | 'pages' | 'media' | 'links' | 'files'
const LIB_FILTERS: { id: LibFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'tools', label: 'Tools' },
  { id: 'pages', label: 'Pages' },
  { id: 'media', label: 'Media' },
  { id: 'links', label: 'Links' },
  { id: 'files', label: 'Files' },
]
const isImage = (i: LibraryItem) => i.mime.startsWith('image/')
const isLink = (i: LibraryItem) => i.source === 'link'
const isPage = (i: LibraryItem) => !isLink(i) && fileKind(i.name, i.mime) === 'page'
const isMedia = (i: LibraryItem) => !isLink(i) && ['image', 'audio', 'video'].includes(fileKind(i.name, i.mime))

/** "5m", "3h", "2d": how long ago, short enough to sit after the file type. */
function age(ts?: number): string {
  if (!ts) return ''
  const s = Math.max(0, Date.now() / 1000 - ts)
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`
  if (s < 86400) return `${Math.round(s / 3600)}h`
  return `${Math.round(s / 86400)}d`
}

function LibRow({ item: given }: { item: LibraryItem }) {
  useSyncExternalStore(subscribeUploadTypes, uploadTypesVersion)
  const item = { ...given, mime: uploadType(given.url) ?? given.mime }
  const url = isLink(item) ? webUrl(item.url) : null
  const open = () => {
    if (url) void openExternal(url.href)
    else openFile({ name: item.name, url: hub.media(item.url), mime: item.mime })
  }
  const kind = item.source === 'tool' ? 'Mini tool' : url ? url.hostname.replace(/^www\./, '') : fileSubtitle(item.name, item.mime)
  const when = age(item.ts)
  return (
    <button className="lib-row" onClick={open} aria-label={isLink(item) ? item.url : item.name}>
      <span className={`lib-thumb${!isImage(item) && !url ? ' doc' : ''}`}>
        {isImage(item) ? <img src={hub.media(item.url)} alt="" loading="lazy" /> : url ? <SiteIcon url={url} /> : <DocIcon name={item.name} mime={item.mime} size={24} />}
      </span>
      <span className="lib-text">
        <span className="lib-name">{isPage(item) && item.source !== 'sent' ? pageFileTitle(item.name) : item.name}</span>
        <span className="lib-sub">{isLink(item) || !when ? kind : `${kind} · ${when}`}</span>
      </span>
    </button>
  )
}

function LibGroup({ id, label, list }: { id: string; label: string; list: LibraryItem[] }) {
  const [limit, more] = useShowMore(id)
  return (
    <div>
      <SectionLabel>{label}</SectionLabel>
      <div className="card card-list">
        {list.slice(0, limit).map((i) => (
          <LibRow key={i.id} item={i} />
        ))}
      </div>
      <ShowMore left={list.length - limit} onClick={more} />
    </div>
  )
}

function Library({ bot }: { bot: Bot }) {
  const profile = bot.profile
  const items = useGroove((s) => s.chats[profile]?.items)
  const uploads = useGroove((s) => s.library[profile])
  const [filter, setFilter] = useState<LibFilter>('all')
  useEffect(() => { void useGroove.getState().loadLibrary(profile, true).catch(() => {}) }, [profile])
  const all = useMemo(() => {
    const fromChat = fromTranscript(items ?? [])
    const tools = (uploads ?? []).filter((i) => i.source === 'tool')
    const known = new Set([...fromChat, ...tools].map((i) => i.id))
    const toolIds = new Set(tools.map((i) => i.id))
    return [...tools, ...fromChat.filter((i) => !toolIds.has(i.id)), ...(uploads ?? []).filter((u) => !known.has(u.id))]
      .sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))
  }, [items, uploads])
  const match: Record<LibFilter, (i: LibraryItem) => boolean> = {
    all: () => true, tools: (i) => i.source === 'tool', pages: (i) => isPage(i) && i.source !== 'tool', media: isMedia, links: isLink,
    files: (i) => !isMedia(i) && !isPage(i) && !isLink(i),
  }
  const shown = all.filter(match[filter])
  const now = Date.now() / 1000
  const midnight = new Date().setHours(0, 0, 0, 0) / 1000
  const groups: [string, LibraryItem[]][] = [
    ['Today', shown.filter((i) => (i.ts ?? 0) >= midnight)],
    ['This week', shown.filter((i) => (i.ts ?? 0) < midnight && (i.ts ?? 0) >= now - 7 * 86400)],
    ['Older', shown.filter((i) => (i.ts ?? 0) < now - 7 * 86400)],
  ]
  return (
    <>
      <div className="lib-filters">
        {LIB_FILTERS.map((f) => (
          <button key={f.id} className={`lib-filter${filter === f.id ? ' on' : ''}`} onClick={() => setFilter(f.id)}>
            {filter === f.id && <motion.span layoutId={`lib-filter-${profile}`} className="lib-filter-bg" transition={{ type: 'spring', stiffness: 520, damping: 42 }} />}
            <span>{f.label}</span>
          </button>
        ))}
      </div>
      <div key={filter} className="lib-list">
      {!shown.length && <div className="library-empty">{filter === 'tools' ? 'This bot has no mini tools yet.' : 'Pages, files, links and photos from this chat show up here'}</div>}
      {groups.map(([label, list]) =>
        list.length ? <LibGroup key={label} id={`lib:${profile}:${filter}:${label}`} label={label} list={list} /> : null,
      )}
      </div>
    </>
  )
}

function RoutineList({ profile }: { profile: string }) {
  const routines = useGroove((s) => s.routines[profile])
  const toggle = useGroove((s) => s.toggleRoutine)
  const say = useGroove((s) => s.say)
  const [pending, setPending] = useState<string | null>(null)
  const [editing, setEditing] = useState<RoutineDraft | null>(null)
  const [limit, more] = useShowMore(`routines:${profile}`)
  const editor = (
    <AnimatePresence>
      {editing && <RoutineEditor key="routine" profile={profile} draft={editing} onClose={() => setEditing(null)} />}
    </AnimatePresence>
  )
  if (!routines?.length) return (
    <>
      <div className="library-empty">No routines yet. Ask this bot to do something on a schedule, or make one here.</div>
      <button className="pill-btn sm routine-new" onClick={() => setEditing({ name: '', when: '', prompt: '' })}>New routine</button>
      {editor}
    </>
  )
  return (
    <>
    <div className="card card-list">
      {routines.slice(0, limit).map((r) => (
        <div key={r.id} className="list-row">
          <button type="button" className="list-text routine-edit"
            onClick={() => setEditing({ id: r.id, name: r.name, when: r.when || r.schedule, prompt: r.prompt ?? '' })}>
            <div className="list-title">{r.name}</div>
            <div className="list-sub">{describeWhen(r.schedule) || r.state}</div>
          </button>
          <button className="switch" role="switch" aria-checked={r.enabled} aria-label={`${r.name} enabled`} disabled={pending !== null} onClick={async () => {
            setPending(r.id)
            try {
              await toggle(profile, r.id, !r.enabled)
            } catch (error) {
              say(error instanceof Error ? error.message : 'Could not update the routine.')
            } finally {
              setPending(null)
            }
          }} />
        </div>
      ))}
    </div>
    <ShowMore left={routines.length - limit} onClick={more} />
    <button className="pill-btn sm routine-new" onClick={() => setEditing({ name: '', when: '', prompt: '' })}>New routine</button>
    {editor}
    </>
  )
}

/** Change a routine's name, time or task, delete it, or make a new one that reports in this bot's chat. */
function RoutineEditor({ profile, draft, onClose }: { profile: string; draft: RoutineDraft; onClose: () => void }) {
  const phone = usePhoneLayout()
  const [name, setName] = useState(draft.name)
  const [when, setWhen] = useState(draft.when)
  const [prompt, setPrompt] = useState(draft.prompt)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const finish = (rows: Routine[]) => {
    useGroove.setState((st) => ({ routines: { ...st.routines, [profile]: rows } }))
    onClose()
  }
  const run = async (path: string, body: Record<string, unknown>) => {
    setBusy(true)
    setError('')
    try {
      finish((await hub.rest<{ routines: Routine[] }>(path, body)).routines)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog title={draft.id ? 'Edit routine' : 'New routine'} sheet={phone} onClose={() => !busy && onClose()}>
      <form className="connector-form scroll" onSubmit={(e) => { e.preventDefault(); void run('/api/routines/save', { profile, id: draft.id, name, when, prompt }) }}>
        <fieldset disabled={busy}>
          <label className="connector-field"><span>Name</span>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Morning brief" /></label>
          <label className="connector-field"><span>When</span>
            <input className="field" value={when} onChange={(e) => setWhen(e.target.value)} required placeholder="0 7 * * *" spellCheck={false} />
            <small>{when.trim() && describeWhen(when) !== when.trim() ? `Runs: ${describeWhen(when)}. ` : ''}{WHEN_HELP}</small></label>
          <div className="routine-picks">
            {WHEN_PICKS.map((p) => (
              <button key={p.when} type="button" className={`pill-btn sm${when.trim() === p.when ? ' primary' : ''}`} onClick={() => setWhen(p.when)}>{p.label}</button>
            ))}
          </div>
          <label className="connector-field"><span>What to do</span>
            <textarea className="field routine-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} required rows={5}
              placeholder="Check my calendar and email, then send me a short brief for today." />
            {!draft.id && <small>It reports in this bot's chat.</small>}</label>
        </fieldset>
        {error && <div className="error-line" role="alert">{error}</div>}
        <div className="dialog-foot">
          {draft.id && (
            <button type="button" className="pill-btn danger" disabled={busy} onClick={() => {
              void ask(`Delete ${draft.name || 'this routine'}? It stops running.`, { confirm: 'Delete', danger: true })
                .then((yes) => { if (yes) void run('/api/routines/delete', { profile, id: draft.id }) })
            }}>Delete</button>
          )}
          <button className="pill-btn primary" type="submit" disabled={busy || !when.trim() || !prompt.trim()}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Dialog>
  )
}

/** The phone's bot page: picture and name, then one row per place to go. Library and Routines open as their own screens. */
function PhoneDetails({ bot, onEdit, onPhoto }: { bot: Bot; onEdit: () => void; onPhoto: () => void }) {
  const profile = bot.profile
  const view = useGroove((s) => s.phoneDetail)
  const set = useGroove((s) => s.set)
  const routines = useGroove((s) => s.routines[profile])
  const muted = useGroove((s) => !!s.muted[profile])
  const health = useGroove((s) => s.health)
  const say = useGroove((s) => s.say)
  const [actions, setActions] = useState(false)
  usePhoneBackDismiss(actions, () => setActions(false))
  useEffect(() => void useGroove.getState().loadRoutines(profile), [profile])
  const link = health?.hermes.links.find((l) => l.profile === profile)
  const computerStatus = hub.demo ? 'Demo' : link?.state === 'connected' ? 'Connected' : link?.state === 'error' ? 'Unavailable' : 'Connecting'
  const on = routines?.filter((r) => r.enabled).length ?? 0
  const back = () => (view === 'home' ? set({ panelOpen: false }) : set({ phoneDetail: 'home' }))
  return (
    <aside className="panel phone-details" style={accentVars(bot) as React.CSSProperties}>
      <header className="phone-bar">
        <button className="icon-btn" onClick={back} aria-label={view === 'home' ? 'Back to chat' : 'Back'}>
          <ChevronLeft size={20} />
        </button>
        {view !== 'home' && <span className="phone-bar-title">{{ library: 'Library', routines: 'Routines', abilities: 'Abilities' }[view]}</span>}
        {view === 'home' && <div className="phone-profile-actions" onKeyDown={(event) => event.key === 'Escape' && setActions(false)}>
          <button className="icon-btn" aria-label="Bot actions" aria-expanded={actions} onClick={() => setActions(!actions)}><MoreHorizontal size={20} /></button>
          {actions && <>
            <button className="menu-scrim" tabIndex={-1} aria-label="Close bot actions" onClick={() => setActions(false)} />
            <div className="menu phone-chat-menu">
              <button className="menu-item" onClick={() => {
                setActions(false)
                if (!navigator.clipboard) say('Open Ghost Bot over HTTPS to copy the bot ID.')
                else void copyText(profile).then(() => say('Bot ID copied.'), () => say('Could not copy the bot ID.'))
              }}><Copy size={17} /> Copy ID</button>
            </div>
          </>}
        </div>}
      </header>
      <div key={view} className="panel-scroll scroll phone-view">
        {view === 'home' && (
          <>
            <div className="phone-hero">
              <button className="phone-hero-avatar" onClick={onPhoto} aria-label="Change photo">
                <Avatar bot={bot} size={104} />
                <span className="phone-hero-camera"><Camera size={15} /></span>
                {bot.featured && <span className="featured-star" aria-label="Pinned bot"><Star size={11} fill="currentColor" strokeWidth={0} /></span>}
              </button>
              <EditableName bot={bot} />
              <button className="phone-hero-role" aria-label="Edit bot job" onClick={onEdit}>{bot.role || 'Add a job'} <Pencil size={12} /></button>
            </div>
            <div className="card card-list phone-rows">
              <button className="phone-row" onClick={() => set({ phoneDetail: 'library' })}>
                <FolderOpen size={18} />
                <span className="phone-row-title">Library</span>
                <ChevronRight size={16} className="phone-row-chev" />
              </button>
              <div className="phone-row">
                <Monitor size={18} />
                <span className="phone-row-title">Computer</span>
                <span className="phone-row-value">{computerStatus}</span>
              </div>
            </div>
            <SectionLabel>Configure bot</SectionLabel>
            <div className="card card-list phone-rows">
              <button className="phone-row" onClick={() => set({ phoneDetail: 'abilities' })}>
                <Sparkles size={18} />
                <span className="phone-row-title">Abilities</span>
                <ChevronRight size={16} className="phone-row-chev" />
              </button>
              <button className="phone-row" onClick={() => set({ page: 'connectors', panelOpen: false })}>
                <Plug size={18} />
                <span className="phone-row-title">Connect apps</span>
                <ChevronRight size={16} className="phone-row-chev" />
              </button>
              <button className="phone-row" onClick={() => set({ phoneDetail: 'routines' })}>
                <Clock size={18} />
                <span className="phone-row-title">Routines</span>
                <span className="phone-row-value">{on ? `${on} on` : 'None'}</span>
                <ChevronRight size={16} className="phone-row-chev" />
              </button>
            </div>
            <div className="card card-list phone-rows phone-gap">
              <div className="phone-row">
                <span className="phone-row-title">Notifications</span>
                <button className="switch" role="switch" aria-checked={!muted} aria-label={`Notifications from ${bot.name}`}
                  onClick={() => void useGroove.getState().setMuted(profile, !muted)} />
              </div>
            </div>
            <p className="phone-caption">{bot.name} notifies you under its own name, in the app and on your devices.</p>
            <SectionLabel>Model</SectionLabel>
            <ModelPicker bot={bot} />
          </>
        )}
        {view === 'library' && <Library bot={bot} />}
        {view === 'routines' && <RoutineList profile={profile} />}
        {view === 'abilities' && <BotAbilities profile={profile} />}
      </div>
    </aside>
  )
}

function EditableName({ bot }: { bot: Bot }) {
  const update = useGroove((s) => s.updateBot)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(bot.name)
  useEffect(() => setName(bot.name), [bot.name])
  const commit = () => {
    setEditing(false)
    const next = name.trim()
    if (next && next !== bot.name) void update(bot.profile, { name: next })
    else setName(bot.name)
  }
  return editing ? (
    <input className="panel-name-input" value={name} autoFocus onChange={(e) => setName(e.target.value)} onBlur={commit} onKeyDown={(e) => (e.key === 'Enter' ? commit() : e.key === 'Escape' && (setName(bot.name), setEditing(false)))} />
  ) : (
    <button className="panel-name" onClick={() => setEditing(true)} aria-label="Rename">
      {bot.name}
      <Pencil size={12} className="panel-name-edit" />
    </button>
  )
}

/**
 * Activity, Library and Abilities for one bot. A tab is drawn the first time you open it and then kept (hidden while
 * another tab shows), so switching tabs is instant and doesn't load the Library or Abilities again from nothing
 * (switching felt slow and had no animation, Owner 8 Dec 2026). The shown tab fades in.
 */
function PanelTabs({ bot, panel }: { bot: Bot; panel: 'activity' | 'library' | 'abilities' }) {
  const [opened, setOpened] = useState<string[]>([panel])
  if (!opened.includes(panel)) setOpened([...opened, panel])
  return (
    <>
      {(['activity', 'library', 'abilities'] as const).filter((t) => t === panel || opened.includes(t)).map((t) => (
        <ReactActivity key={t} mode={t === panel ? 'visible' : 'hidden'}>
          <div className="panel-scroll scroll panel-pane" role="tabpanel">
            <div className="panel-body">
              {t === 'activity' && <Activity bot={bot} />}
              {t === 'library' && <Library bot={bot} />}
              {t === 'abilities' && <BotAbilities profile={bot.profile} />}
            </div>
          </div>
        </ReactActivity>
      ))}
    </>
  )
}

export function InfoPanel() {
  const active = useGroove((s) => s.active)
  const bot = useGroove((s) => s.bots.find((b) => b.profile === active))
  const panel = useGroove((s) => s.panel)
  const set = useGroove((s) => s.set)
  const say = useGroove((s) => s.say)
  const [job, setJob] = useState<string | null>(null)
  const [savingJob, setSavingJob] = useState(false)
  const [jobError, setJobError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const phone = usePhoneLayout()
  if (!bot) return null

  const setAvatar = async (f?: File) => {
    if (!f || hub.demo) return
    try {
      const res = await fetch(hub.media(`/api/avatar?profile=${encodeURIComponent(bot.profile)}`), { method: 'POST', headers: { 'Content-Type': f.type }, body: f })
      if (!res.ok) throw new Error((await res.json()).error)
      void useGroove.getState().loadRoster()
    } catch (e) {
      say(`Photo not saved: ${(e as Error).message}`)
    }
  }

  const jobDialog = job !== null && <Dialog title={`Edit ${bot.name}'s job`} onClose={() => !savingJob && setJob(null)}>
    <textarea className="field" aria-label="Job description" autoFocus rows={5} value={job} onChange={(e) => setJob(e.target.value)} />
    {jobError && <p className="error-line">{jobError}</p>}
    <div className="dialog-foot"><button className="pill-btn primary" disabled={savingJob || !job.trim()} onClick={async () => {
      setSavingJob(true)
      try { await useGroove.getState().updateBot(bot.profile, {}, job.trim()); setJob(null) }
      catch (e) { setJobError((e as Error).message) }
      finally { setSavingJob(false) }
    }}>Save job</button></div>
  </Dialog>

  if (phone) {
    return (
      <>
        <PhoneDetails bot={bot} onEdit={() => { setJob(bot.description || bot.role || ''); setJobError('') }} onPhoto={() => file.current?.click()} />
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => (void setAvatar(e.target.files?.[0]), (e.target.value = ''))} />
        {jobDialog}
      </>
    )
  }

  return (
    <aside className="panel" style={accentVars(bot) as React.CSSProperties}>
      <div className="panel-top drag" data-tauri-drag-region>
        <button className="icon-btn no-drag" onClick={() => set({ panelOpen: false })} aria-label="Hide details">
          <X size={18} />
        </button>
      </div>
        <div className="panel-hero">
          <button className="panel-avatar" onClick={() => file.current?.click()} aria-label="Change photo">
            <Avatar bot={bot} size={64} />
            <span className="panel-avatar-edit">
              <Camera size={14} />
            </span>
          </button>
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => (void setAvatar(e.target.files?.[0]), (e.target.value = ''))} />
          <EditableName bot={bot} />
          {bot.role && <button className="panel-role" aria-label="Edit bot job" onClick={() => { setJob(bot.description || bot.role); setJobError('') }}>{bot.role} <Pencil size={11} /></button>}
          <div className="tabs" role="tablist">
            {(['activity', 'library', 'abilities'] as const).map((t) => (
              <button key={t} role="tab" aria-selected={panel === t} className={`tab${panel === t ? ' on' : ''}`} onClick={() => set({ panel: t })}>
                {/* One highlight that slides to the tab you pick, instead of a jump. */}
                {panel === t && <motion.span layoutId="panel-tab" className="tab-bg" transition={{ type: 'spring', stiffness: 520, damping: 42 }} />}
                <span>{{ activity: 'Activity', library: 'Library', abilities: 'Abilities' }[t]}</span>
              </button>
            ))}
          </div>
        </div>
      <PanelTabs key={bot.profile} bot={bot} panel={panel} />
      {jobDialog}
    </aside>
  )
}
