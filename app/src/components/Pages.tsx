import { useSyncExternalStore } from 'react'
import { appearance } from '../lib/webAppearance'
import { appearanceOptions, preferenceOf } from '../lib/appearance'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { ArrowLeft, Bell, BarChart3, Bot as BotIcon, Brain, Check, ChevronRight, Cloud, CloudDownload, Cpu, Lock, Monitor, Plug, Search, Settings, Shield, Sparkles, Trash2, Wrench, X } from 'lucide-react'
import { Dialog } from './NewBotDialog'
import type { Skill } from '../types'
import { hub, isHostedHubPage, isTauri } from '../lib/hub'
import { useGroove } from '../lib/store'
import { usePhoneBackDismiss } from '../lib/phoneBack'
import { Avatar } from './Avatar'
import { NotificationSettings } from './NotificationSettings'
import { VaultSettings } from './Vault'
import { MemoryKeeperSettings } from './MemoryKeeper'
import { BrowserStealth } from './BrowserStealth'
import { UsageSettings } from './UsageSettings'
import { AgentBridgeSettings } from './AgentBridge'
import type { Bot } from '../types'
import { BETA, RELEASES } from '../lib/releases'
import { keySavedText, keyStatusText, type ProviderKeyInfo, type ProviderKeySaved } from '../lib/providerKey'

export function PageShell({ title, sub, children, tools, settings }: { title: string; sub?: string; children: React.ReactNode; tools?: React.ReactNode; settings?: boolean }) {
  const set = useGroove((s) => s.set)
  return (
    <main className={`page${settings ? ' settings-page' : ''}`}>
      <header className="page-head drag" data-tauri-drag-region>
        <button className="icon-btn no-drag" onClick={() => set({ page: 'chat' })} aria-label="Back to chat">
          {settings ? <><ArrowLeft size={18} className="settings-back-arrow" /><X size={18} className="settings-close" /></> : <ArrowLeft size={18} />}
        </button>
        <div className="page-titles" data-tauri-drag-region>
          <h1>{title}</h1>
          {sub && <p>{sub}</p>}
        </div>
        <div className="page-tools no-drag">{tools}</div>
      </header>
      <div className="page-body scroll">
        <div className="page-inner">{children}</div>
      </div>
    </main>
  )
}

function BotPicker({ value, onChange }: { value: string; onChange: (p: string) => void }) {
  const bots = useGroove((s) => s.bots)
  return (
    <div className="bot-picker">
      {bots.filter((b) => !b.hidden).map((b) => (
        <button key={b.profile} className={`bot-pick${value === b.profile ? ' on' : ''}`} onClick={() => onChange(b.profile)} aria-label={b.name}>
          <Avatar bot={b} size={24} rest />
          <span>{b.name}</span>
        </button>
      ))}
    </div>
  )
}

/** Ask the open bot to do a setup step in chat, so the same thing works by typing too. */
function askBot(bot: Bot | undefined, text: string) {
  if (!bot) return
  const s = useGroove.getState()
  s.set({ drafts: { ...s.drafts, [bot.profile]: text }, page: 'chat' })
  void s.openBot(bot.profile)
  window.dispatchEvent(new CustomEvent('groove:draft', { detail: { profile: bot.profile, text } }))
}

export function SkillsPage() {
  const active = useGroove((s) => s.active)
  const [profile, setProfile] = useState(active)
  const skills = useGroove((s) => s.skills[profile])
  const bot = useGroove((s) => s.bots.find((b) => b.profile === profile))
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<Skill | null>(null)
  useEffect(() => void useGroove.getState().loadSkills(profile), [profile])
  const groups = useMemo(() => {
    const term = q.trim().toLowerCase()
    const list = (skills ?? []).filter((s) => !term || `${s.name} ${s.description} ${s.category}`.toLowerCase().includes(term))
    const by = new Map<string, typeof list>()
    for (const s of list) {
      const key = s.source === 'external' ? 'Your skills' : s.source === 'bot' ? `Only ${bot?.name ?? 'this bot'}` : s.category || 'Built in'
      by.set(key, [...(by.get(key) ?? []), s])
    }
    return [...by.entries()]
  }, [skills, q, bot?.name])
  return (
    <PageShell title="Skills" sub="Shared instructions every bot can use. Each skill is a SKILL.md folder."
      tools={
        <div className="page-search">
          <Search size={15} />
          <input placeholder="Search skills" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && (
            <button onClick={() => setQ('')} aria-label="Clear">
              <X size={13} />
            </button>
          )}
        </div>
      }>
      <BotPicker value={profile} onChange={setProfile} />
      <div className="page-actions">
        <button className="pill-btn sm" onClick={() => askBot(bot, 'Create a new skill that ')}>
          <Sparkles size={14} /> New skill in chat
        </button>
        <button className="pill-btn sm" onClick={() => askBot(bot, 'Install the skill from this link: ')}>
          Install from a link
        </button>
      </div>
      {!skills && <div className="empty-note">Loading skills…</div>}
      {skills && !groups.length && <div className="empty-note">No skills match.</div>}
      {groups.map(([name, list]) => (
        <section key={name} className="page-section">
          <h2>
            {name} <span>{list.length}</span>
          </h2>
          <div className="tile-grid">
            {list.map((s) => (
              <button key={s.path || s.name} type="button" className="tile" onClick={() => setOpen(s)}>
                <div className="tile-ico">
                  <Sparkles size={15} />
                </div>
                <div className="tile-text">
                  <div className="tile-title">{s.name}</div>
                  <div className="tile-desc">{s.description || 'No description'}</div>
                </div>
                <ChevronRight size={15} className="tile-chev" />
              </button>
            ))}
          </div>
        </section>
      ))}
      {open && <SkillDialog profile={profile} skill={open} onClose={() => setOpen(null)}
        onChanged={() => { setOpen(null); void useGroove.getState().loadSkills(profile) }} />}
    </PageShell>
  )
}

/** View a skill's SKILL.md, edit and save it, or delete the skill. Owner's own edit — the curator's agent-lock
 *  only stops the bots from changing a skill, not the owner. */
function SkillDialog({ profile, skill, onClose, onChanged }: {
  profile: string; skill: Skill; onClose: () => void; onChanged: () => void
}) {
  const say = useGroove((s) => s.say)
  const [text, setText] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    hub.rest<{ content: string }>(`/api/skills/file?profile=${encodeURIComponent(profile)}&path=${encodeURIComponent(skill.path)}`)
      .then((d) => { setText(d.content); setSaved(d.content) }).catch((e: Error) => setError(e.message))
  }, [profile, skill.path])
  const save = async () => {
    if (text === null || busy) return
    setBusy(true)
    try {
      await hub.rest('/api/skills/save', { profile, path: skill.path, content: text })
      say(`Saved ${skill.name}`)
      onChanged()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const remove = async () => {
    if (!window.confirm(`Delete the skill “${skill.name}”? This removes its folder for good.`)) return
    setBusy(true)
    try {
      await hub.rest('/api/skills/delete', { profile, path: skill.path })
      say(`Deleted ${skill.name}`)
      onChanged()
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <Dialog title={skill.name} onClose={onClose} wide>
      <div className="skill-editor">
        <div className="tile-desc">{skill.description || 'No description'}</div>
        {error && <div className="form-error">{error}</div>}
        {text === null ? <div className="empty-note">Loading…</div> : (
          <textarea className="field skill-md" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)}
            aria-label={`${skill.name} SKILL.md`} rows={18} />
        )}
        <div className="dialog-foot skill-foot">
          <button type="button" className="pill-btn sm danger" disabled={busy || text === null} onClick={() => void remove()}>
            <Trash2 size={14} /> Delete
          </button>
          <div className="skill-foot-right">
            <button type="button" className="pill-btn" onClick={onClose}>Close</button>
            <button type="button" className="pill-btn primary" disabled={busy || text === null || text === saved} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  )
}

/** A list every bot shares, one item per line: Owner's rules, or the facts every bot knows about him.
 *  Saving writes it into each bot's notes on this PC at once. */
function SharedList({ path, field, label, hint, placeholder, noun }: {
  path: string; field: 'rules' | 'facts'; label: string; hint: string; placeholder: string; noun: string
}) {
  const [text, setText] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    hub.rest<Record<string, string[]>>(path).then((r) => { const t = (r[field] ?? []).join('\n'); setText(t); setSaved(t) }).catch(() => setText(''))
  }, [path, field])
  const save = async () => {
    if (text === null) return
    setBusy(true)
    try {
      const items = text.split('\n').map((l) => l.replace(/^[-•]\s*/, '').trim()).filter(Boolean)
      const r = await hub.rest<Record<string, string[]>>(path, { [field]: items })
      const t = (r[field] ?? items).join('\n')
      setSaved(t)
      setText(t)
    } catch (e) {
      useGroove.getState().say(`${noun} not saved: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="owner-rules">
      <div className="tile-desc">{hint}</div>
      <textarea className="field" rows={6} aria-label={label} value={text ?? ''} disabled={text === null} onChange={(e) => setText(e.target.value)}
        placeholder={placeholder} />
      <div><button className="pill-btn" disabled={busy || text === null || text === saved} onClick={() => void save()}>{busy ? 'Saving…' : `Save ${noun.toLowerCase()}`}</button></div>
    </div>
  )
}

const OwnerFacts = () => (
  <SharedList path="/api/owner-facts" field="facts" noun="Facts" label="What every bot knows about you"
    hint="Facts about you, one per line: who you are, your work, your family, your things. Every bot knows them, and a bot can add one when you tell it about yourself."
    placeholder={'I work from home.\nI have a dog called Milo.'} />
)

/** Your own profile, pasted in once (from ChatGPT's memory, a note, anything): who you are, how to talk to you, the
 *  workflows you taught your bots. It is saved on your PC as the shared knowledge page profile.md, and every bot
 *  reads it. Each user loads their own; nothing about anyone is built into the app. */
function OwnerProfile() {
  const [text, setText] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const [max, setMax] = useState(40000)
  useEffect(() => {
    hub.rest<{ text: string; max?: number }>('/api/owner-profile')
      .then((r) => { setText(r.text ?? ''); setSaved(r.text ?? ''); if (r.max) setMax(r.max) })
      .catch(() => setText(''))
  }, [])
  const save = async () => {
    if (text === null) return
    setBusy(true)
    try {
      const r = await hub.rest<{ text: string }>('/api/owner-profile', { text })
      setSaved(r.text ?? '')
      setText(r.text ?? '')
      useGroove.getState().say(r.text ? 'Profile saved. Every bot reads it from now on.' : 'Profile removed.')
    } catch (e) {
      useGroove.getState().say(`Profile not saved: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="owner-rules">
      <div className="tile-desc">
        Paste a profile about yourself, for example the one ChatGPT or another assistant made for you: who you are, how you
        like to be spoken to, your projects and the routines you want your bots to follow. It stays on this PC and every bot reads it.
      </div>
      <textarea className="field" rows={12} aria-label="Your profile" value={text ?? ''} disabled={text === null}
        maxLength={max} onChange={(e) => setText(e.target.value)}
        placeholder={'About me\n- Call me …\n\nHow to talk to me\n- Lead with the answer …\n\nWorkflows\n- …'} />
      <div className="owner-profile-foot">
        <button className="pill-btn" disabled={busy || text === null || text === saved} onClick={() => void save()}>{busy ? 'Saving…' : 'Save profile'}</button>
        {text !== null && <small className="tile-desc">{text.length.toLocaleString()} / {max.toLocaleString()} characters</small>}
      </div>
    </div>
  )
}

/** Owner's approval rules for every bot. The guard checks them on each action: a rule matches when the action
 *  contains all of its words. Ask first always wins. */
const AskRules = () => (
  <SharedList path="/api/approval-rules?kind=ask" field="rules" noun="Rules" label="Ask first"
    hint="Ask first: any action that contains all the words of a line waits for your OK, even if it would normally run on its own. One rule per line, up to 20."
    placeholder={'send email\ngit push\ndelete file'} />
)

const AllowRules = () => (
  <SharedList path="/api/approval-rules?kind=allow" field="rules" noun="Rules" label="Allow without asking"
    hint="Allow without asking: a send, purchase or delete that contains all the words of a line runs without a card. Ask first wins. Changes to bots or to these settings always ask."
    placeholder={'send message discord\ndelete file workspace'} />
)

const OwnerRules = () => (
  <SharedList path="/api/owner-rules" field="rules" noun="Rules" label="Rules for every bot"
    hint="How the bots should behave, one rule per line: language, tone, times, what to avoid. Facts about you go in About you."
    placeholder={'Keep answers short.\nDon\u2019t remind me about work after 10 pm.'} />
)

/** A provider's API key, typed here and never in a chat. The hub hands it to every bot's Hermes and never shows it again. */
function ProviderKey({ slug }: { slug: string }) {
  const [info, setInfo] = useState<ProviderKeyInfo | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const load = () => hub.rest<ProviderKeyInfo>(`/api/providers/key?slug=${slug}`).then(setInfo).catch(() => setInfo(null))
  useEffect(() => { if (!hub.demo) void load() }, [slug])
  const name = info?.name ?? 'OpenRouter'
  const save = async (drop: boolean) => {
    setBusy(true)
    setNote('')
    try {
      const r = await hub.rest<ProviderKeySaved>('/api/providers/key/save', drop ? { slug, remove: true } : { slug, key: key.trim() })
      setNote(keySavedText(name, r, drop))
      await load()
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setKey('')
      setBusy(false)
    }
  }
  if (hub.demo) return null
  return (
    <div className="local-models">
      <div className="local-models-head">
        <div>
          <div className="tile-title">{name} key</div>
          <div className="tile-desc">{keyStatusText(info)} Paste the key here, never in a chat. Set a credit limit on the key on the {name} website first.</div>
        </div>
        {info?.saved && <button className="pill-btn" disabled={busy} onClick={() => void save(true)}>Remove</button>}
      </div>
      <div className="form-row">
        <input className="field" type="password" autoComplete="off" spellCheck={false} value={key} placeholder={info?.saved ? 'Paste a new key to replace it' : 'Paste your key'}
          onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && key.trim()) void save(false) }} />
        <button className="pill-btn" disabled={busy || !key.trim()} onClick={() => void save(false)}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
      {note && <div className="tile-desc">{note}</div>}
    </div>
  )
}

interface LocalModelRow { name: string; sizeVram: number; size: number; expiresAt?: string | null; busy: string[] }

/** Local models in GPU memory: who is using them, when they free the GPU, and a button to free it now. */
function LocalModels() {
  const bots = useGroove((s) => s.bots)
  const [rows, setRows] = useState<LocalModelRow[] | null>(null)
  const [hold, setHold] = useState('30m')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => hub.rest<{ loaded: LocalModelRow[]; hold: string }>('/api/local-models')
    .then((r) => { setRows(r.loaded ?? []); setHold(r.hold || '30m') }).catch(() => setRows([]))
  useEffect(() => { void load(); const t = setInterval(load, 15000); return () => clearInterval(t) }, [])
  const nameOf = (p: string) => bots.find((b) => b.profile === p)?.name ?? p
  const free = async () => {
    setBusy(true)
    try {
      const r = await hub.rest<{ unloaded: string[]; busy: string[] }>('/api/local-models/unload', {})
      setNote(r.busy.length ? `Still answering, left loaded: ${r.busy.join(', ')}.` : r.unloaded.length ? 'GPU freed. The next message loads the model again.' : 'Nothing was loaded.')
      await load()
    } finally {
      setBusy(false)
    }
  }
  const until = (iso?: string | null) => {
    const t = iso ? Date.parse(iso) : NaN
    if (!Number.isFinite(t) || t - Date.now() > 24 * 3600e3) return ''
    const min = Math.max(0, Math.round((t - Date.now()) / 60000))
    return min ? ` · frees the GPU in ${min} min` : ' · freeing the GPU'
  }
  return (
    <div className="local-models">
      <div className="local-models-head">
        <div>
          <div className="tile-title">Local models in memory</div>
          <div className="tile-desc">A local model loads on the first message and frees the GPU {hold.replace('m', ' minutes')} after its last use. Only one big model runs at a time.</div>
        </div>
        <button className="pill-btn" disabled={busy || !rows?.length} onClick={() => void free()}>{busy ? 'Freeing…' : 'Free GPU now'}</button>
      </div>
      {rows?.length ? rows.map((r) => (
        <div key={r.name} className="form-row">
          <span className="label">{r.name}</span>
          <span className="tile-desc">{(r.sizeVram / 1024 ** 3).toFixed(1)} GB on GPU{r.busy.length ? ` · answering for ${r.busy.map(nameOf).join(', ')}` : until(r.expiresAt)}</span>
        </div>
      )) : <div className="tile-desc">{rows ? 'None. The GPU is free.' : 'Checking…'}</div>}
      {note && <div className="tile-desc">{note}</div>}
    </div>
  )
}

type PhoneUpdate = { runtimeVersion: string; upToDate: boolean; latest: { id?: string; commit?: string; createdAt: string } | null; released?: { id?: string; commit?: string; createdAt: string } | null; status: { state: string; message?: string } }

type Runaway = {
  settings: { enabled: boolean; maxMinutes: number; idleMinutes: number; repeat: number; maxTools: number }
  log: { profile: string; at: number; why: string; minutes: number; stopped: boolean; error?: string }[]
  running: Record<string, { minutes: number; tools: number }>
}
const RUNAWAY_FIELDS: { key: 'maxMinutes' | 'idleMinutes' | 'repeat' | 'maxTools'; label: string; unit: string }[] = [
  { key: 'maxMinutes', label: 'Longest reply', unit: 'min' },
  { key: 'idleMinutes', label: 'Stuck with no progress', unit: 'min' },
  { key: 'repeat', label: 'Same step repeated', unit: 'times' },
  { key: 'maxTools', label: 'Most steps in one reply', unit: 'steps' },
]

/** The hub's runaway guard: stops a reply that is stuck or looping, so no model burns the GPU or money on a glitch. */
function RunawayGuard() {
  const [view, setView] = useState<Runaway | null>(null)
  const bots = useGroove((s) => s.bots)
  const load = () => hub.rest<Runaway>('/api/runaway').then(setView).catch(() => setView(null))
  useEffect(() => { void load() }, [])
  const save = (changes: Partial<Runaway['settings']>) => hub.rest<Runaway>('/api/runaway', changes).then(setView).catch(() => undefined)
  const name = (profile: string) => bots.find((b) => b.profile === profile)?.name ?? profile
  if (!view?.settings) return null
  const s = view.settings
  return (
    <div className="local-models">
      <div className="local-models-head">
        <div>
          <div className="tile-title">Runaway guard</div>
          <div className="tile-desc">Stops a reply that is stuck, loops on the same step or runs too long, so a local model doesn't keep the GPU busy and a paid model doesn't keep spending. The bot tells you in its chat when it happens.</div>
        </div>
        <button className={`pill-btn${s.enabled ? ' primary' : ''}`} onClick={() => void save({ enabled: !s.enabled })}>{s.enabled ? 'On' : 'Off'}</button>
      </div>
      {s.enabled && RUNAWAY_FIELDS.map((f) => (
        <div className="form-row" key={f.key}>
          <span className="label">{f.label}</span>
          <span className="tile-desc">
            <input className="field runaway-num" type="number" min={1} max={600} defaultValue={s[f.key]} aria-label={f.label}
              onBlur={(e) => { const n = Number(e.target.value); if (n > 0 && n !== s[f.key]) void save({ [f.key]: n }) }} /> {f.unit}
          </span>
        </div>
      ))}
      <div className="form-row">
        <span className="label">Recent stops</span>
        <span className="tile-desc">{view.log.length ? '' : 'None yet.'}</span>
      </div>
      {view.log.slice(0, 5).map((l) => (
        <div className="tile-desc" key={`${l.profile}${l.at}`}>
          {new Date(l.at * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {name(l.profile)}: {l.stopped ? 'stopped' : 'could not stop'} because {l.why}.
        </div>
      ))}
    </div>
  )
}

type CodeUpdate = {
  ok: boolean; error?: string; available: boolean; behind?: number; ahead?: number; upstream?: string; current?: string
  changes?: string[]; localEdits?: string[]; desktop?: boolean; iphoneRebuild?: boolean; checkedAt?: number; platform?: string
  status: { state: string; message?: string; restart?: boolean; notes?: string[] }
  last?: { from: string; to: string; at: number; notes?: string[] } | null
}

/** Ghost Bot's own code (hub, apps): new code from this install's GitHub copy, installed only when the owner taps
 *  Update. Their bots, groups, facts and chats are never part of it (hub/groove_hub/code_updates.py). */
function CodeUpdates() {
  const [view, setView] = useState<CodeUpdate | null>(null)
  const load = (check = false) => hub.rest<CodeUpdate>(`/api/code-update${check ? '?check=1' : ''}`).then(setView).catch(() => undefined)
  useEffect(() => { void load(true) }, [])
  const busy = view?.status.state === 'updating'
  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => void load(), 4000)
    return () => clearInterval(t)
  }, [busy])
  const apply = () => hub.rest<CodeUpdate>('/api/code-update/apply', {}).then(setView).catch(() => undefined)
  if (!view) return null
  const mac = view.platform === 'darwin'
  const when = view.checkedAt ? new Date(view.checkedAt * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''
  return (
    <div className="local-models">
      <div className="local-models-head">
        <div>
          <div className="tile-title">Ghost Bot updates</div>
          <div className="tile-desc">New Ghost Bot code from GitHub for the hub{mac ? ', the Mac app' : ''} and the iPhone app. Your bots, groups, facts, chats and settings stay as they are. Nothing changes until you tap Update.</div>
        </div>
        {view.available && !busy
          ? <button className="pill-btn primary" onClick={() => void apply()}>Update</button>
          : <button className="pill-btn" disabled={busy} onClick={() => void load(true)}>{busy ? 'Updating…' : 'Check now'}</button>}
      </div>
      <div className="form-row">
        <span className="label">Status</span>
        <span className="tile-desc">{!view.ok ? view.error : busy ? view.status.message : view.available ? `${view.behind} new change${view.behind === 1 ? '' : 's'} waiting` : `Up to date${view.current ? ` (${view.current})` : ''}${when ? ` · checked ${when}` : ''}`}</span>
      </div>
      {view.available && !busy && !!view.changes?.length && (
        <ul className="tile-desc code-update-list">{view.changes.slice(0, 8).map((c) => <li key={c}>{c}</li>)}</ul>
      )}
      {view.available && !busy && !!view.localEdits?.length && (
        <div className="tile-desc">This copy has its own edits ({view.localEdits.slice(0, 3).join(', ')}{view.localEdits.length > 3 ? '…' : ''}). They are kept; if they clash with the new code, nothing changes and you're told which files.</div>
      )}
      {view.available && !busy && mac && view.desktop && <div className="tile-desc">The Mac app is rebuilt too (a few minutes); quit and reopen it afterwards.</div>}
      {view.available && !busy && view.iphoneRebuild && <div className="tile-desc">This one also needs a new iPhone build from the Mac (`npm run iphone` in mobile).</div>}
      {(view.status.state === 'failed' || view.status.state === 'done') && <div className="tile-desc">{view.status.message}</div>}
      {view.status.state === 'done' && view.status.notes?.map((n) => <div className="tile-desc" key={n}>{n}</div>)}
    </div>
  )
}

/** iPhone app updates: the hub builds the phone app's code and Ghost Bot picks it up on its next launch. */
function PhoneUpdates() {
  const [view, setView] = useState<PhoneUpdate | null>(null)
  const load = () => hub.rest<PhoneUpdate>('/api/phone-update').then(setView).catch(() => setView(null))
  useEffect(() => { void load() }, [])
  useEffect(() => {
    if (view?.status.state !== 'publishing') return
    const t = setInterval(load, 4000)
    return () => clearInterval(t)
  }, [view?.status.state])
  const publish = () => hub.rest<PhoneUpdate>('/api/phone-update/publish', {}).then(setView).catch(() => undefined)
  // Owner's own OK on the PC, the same as tapping Update on the iPhone: the phone may now download this update.
  const release = (id: string) => hub.rest('/api/phone-update/release', { id }).then(load).catch(() => undefined)
  const waiting = view?.latest?.id && view.latest.id !== view.released?.id ? view.latest.id : ''
  const busy = view?.status.state === 'publishing'
  const when = view?.latest ? new Date(view.latest.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''
  return (
    <div className="local-models">
      <div className="local-models-head">
        <div>
          <div className="tile-title">iPhone app updates</div>
          <div className="tile-desc">New app code reaches Ghost Bot over Tailscale, with no Mac needed. Only you decide: a new version reaches the iPhone after you approve it here or tap Update there. Changes to native parts still need a rebuild on the Mac.</div>
        </div>
        <button className="pill-btn" disabled={!view || busy} onClick={() => void publish()}>{busy ? 'Building…' : 'Send update now'}</button>
      </div>
      <div className="form-row">
        <span className="label">Latest</span>
        <span className="tile-desc">{view?.latest ? `${view.latest.commit || 'update'} · ${when} · app version ${view.runtimeVersion}${view.upToDate ? '' : ' · newer code waiting'}` : view ? 'None yet' : 'Checking…'}</span>
      </div>
      <div className="form-row">
        <span className="label">On your iPhone</span>
        <span className="tile-desc">{!view ? '…' : !view.released ? 'Nothing approved yet.' : view.released.id === view.latest?.id ? `${view.released.commit || 'update'} (the latest)` : `${view.released.commit || 'update'} · a newer one waits for your OK`}</span>
        {waiting && <button className="pill-btn sm primary" onClick={() => void release(waiting)}>Approve for my iPhone</button>}
      </div>
      {view?.status.state === 'failed' && <div className="tile-desc">{view.status.message}</div>}
    </div>
  )
}

/** The logo, the version with its Beta label, and what each version brought (same list as the iPhone). */
function VersionHistory() {
  return (
    <div className="version-history">
      <div className="version-hero">
        <img src="/icon.svg" alt="" width={56} height={56} />
        <div>
          <div className="tile-title">Ghost Bot {__APP_VERSION__} {BETA && <span className="beta-badge">BETA</span>}</div>
          <div className="tile-desc">A beta for you only. Nothing changes on your iPhone until you tap Update there.</div>
        </div>
      </div>
      {RELEASES.map((r) => (
        <div key={r.version} className="version-row">
          <div className="version-row-head"><strong>{r.version}</strong>{r.version === __APP_VERSION__ && <small>This PC</small>}<span>{r.date}</span></div>
          <ul>{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
      ))}
    </div>
  )
}

function Stat({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">
        {ok !== undefined && <span className={`dot ${ok ? 'done' : 'error'}`} />}
        {value}
      </div>
    </div>
  )
}

// Names and groups as of 25 Nov 2026 (the owner found Settings hard to find things in): you, your bots, models and
// what they cost, privacy, this PC, and the app. Section ids stay the same so deep links keep working.
const SECTION_TITLES: Record<string, string> = {
  profile: 'Profile', 'about-you': 'About you', 'my-profile': 'Your profile', notifications: 'Notifications',
  rules: 'Instructions for every bot', agents: 'Claude and Codex', memory: 'Memory', chats: 'Chat history', hidden: 'Hidden bots',
  models: 'Models and API keys', usage: 'Usage and costs',
  approvals: 'Approvals', vault: 'Vault',
  computer: 'This PC', updates: 'About Ghost Bot',
}

/** PC settings: a left nav of groups, each showing its sections as cards (phones keep the drill-down list). */
const DESK_GROUPS: { id: string; label: string; icon: React.ReactNode; sections?: string[] }[] = [
  // Usage and Vault moved to the top (Owner, 27 Nov 2026); vault shows before the approval rules.
  { id: 'general', label: 'Profile', icon: <Settings size={16} />, sections: ['profile', 'about-you', 'my-profile'] },
  { id: 'usage', label: 'Usage and costs', icon: <BarChart3 size={16} />, sections: ['usage'] },
  { id: 'privacy', label: 'Privacy and security', icon: <Shield size={16} />, sections: ['vault', 'approvals'] },
  { id: 'notifications', label: 'Notifications', icon: <Bell size={16} />, sections: ['notifications'] },
  { id: 'bots', label: 'Bots', icon: <BotIcon size={16} />, sections: ['rules', 'agents', 'browser', 'chats', 'hidden'] },
  { id: 'memory', label: 'Memory', icon: <Brain size={16} />, sections: ['memory'] },
  { id: 'models', label: 'Models and API keys', icon: <Cloud size={16} />, sections: ['models'] },
  { id: 'computer', label: 'This PC', icon: <Monitor size={16} />, sections: ['computer'] },
  { id: 'updates', label: 'About', icon: <CloudDownload size={16} />, sections: ['updates'] },
]

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const reduce = useReducedMotion()
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <motion.div className="scrim settings-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: reduce ? 0 : 0.16 }} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div className="settings-modal" role="dialog" aria-modal="true" aria-label="Settings"
        initial={{ opacity: 0, scale: 0.97, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98, y: 6 }}
        transition={reduce ? { duration: 0 } : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }}>
        <button className="icon-btn ghost sm settings-modal-close" onClick={onClose} aria-label="Close settings"><X size={17} /></button>
        <SettingsPage desk />
      </motion.div>
    </motion.div>
  )
}

export function SettingsPage({ embedded = false, desk = false }: { embedded?: boolean; desk?: boolean }) {
  const preference = useSyncExternalStore(appearance.subscribe, appearance.get)
  const [section, setSection] = useState('')
  const [group, setGroup] = useState('general')
  const deskPane = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (deskPane.current) deskPane.current.scrollTop = 0 }, [group])
  const sheetContent = useRef<HTMLDivElement>(null)
  usePhoneBackDismiss(embedded && Boolean(section), () => setSection(''))
  useLayoutEffect(() => {
    const scroll = sheetContent.current?.closest('.sheet-content, .page-body')
    if (scroll) scroll.scrollTop = 0
  }, [section])
  const health = useGroove((s) => s.health)
  const models = useGroove((s) => s.models)
  const userName = useGroove((s) => s.userName)
  const sections = useGroove((s) => s.sections)
  const conn = useGroove((s) => s.conn)
  const set = useGroove((s) => s.set)
  const setSections = useGroove((s) => s.setSections)
  const say = useGroove((s) => s.say)
  const [groups, setGroups] = useState(sections.join(', '))
  const [update, setUpdate] = useState('')
  const allBots = useGroove((state) => state.bots)
  const hiddenBots = allBots.filter((bot) => bot.hidden)
  useEffect(() => setGroups(sections.join(', ')), [sections])
  useEffect(() => {
    void useGroove.getState().loadHealth()
    void useGroove.getState().loadModels()
  }, [])

  const [archiving, setArchiving] = useState(false)
  const [archiveNote, setArchiveNote] = useState('')
  const archiveAll = async () => {
    if (!window.confirm('Archive every chat to this PC and then clear them all?')) return
    setArchiving(true)
    try {
      const res = await hub.rest<{ folder: string; results: { profile: string; cleared: boolean; note?: string }[] }>('/api/chats/archive', { clear: true })
      const cleared = res.results.filter((r) => r.cleared).length
      const skipped = res.results.filter((r) => !r.cleared && r.note && !/empty|no chat/.test(r.note))
      setArchiveNote(`${cleared} chats archived to ${res.folder}${skipped.length ? `, ${skipped.length} skipped (${skipped.map((r) => r.profile).join(', ')})` : ''}`)
      useGroove.setState({ chats: {}, unread: {}, newSince: {} })
      const state = useGroove.getState()
      await state.loadRoster()
    } catch (e) {
      say(`Archive failed: ${(e as Error).message ?? e}`)
    } finally {
      setArchiving(false)
    }
  }

  const checkUpdate = async () => {
    if (!isTauri()) {
      setUpdate('Updates are delivered through the desktop app. In a browser, the hub serves the latest build.')
      return
    }
    setUpdate('Checking…')
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      if (!await invoke<boolean>('desktop_updates_supported')) {
        setUpdate('Install new iPhone builds through the same method you used to install Ghost Bot.')
        return
      }
      const { check } = await import('@tauri-apps/plugin-updater')
      const found = await check()
      if (!found) return setUpdate('You are on the latest version.')
      setUpdate(`Downloading ${found.version}…`)
      await found.downloadAndInstall()
      const { relaunch } = await import('@tauri-apps/plugin-process')
      await relaunch()
    } catch (e) {
      const message = String((e as Error)?.message ?? e)
      // The repo is private, so GitHub's public release feed can't be read: the update source is this PC, which
      // runs the latest Ghost Bot from GitHub. Compare with the hub's version instead of showing the raw error.
      if (/release JSON|fetch|404|network|request/i.test(message)) {
        const hubVersion = health?.hub
        setUpdate(!hubVersion || hubVersion === __APP_VERSION__
          ? 'You are on the latest version on this PC.'
          : `Version ${hubVersion} is on this PC. Rebuild the Ghost Bot app to use it.`)
        return
      }
      setUpdate(`Update check failed: ${message}`)
    }
  }
  const hermesUp = health?.hermes.links.some((l) => l.state === 'connected')

  const content = (
    <>
      <section className="page-section" data-settings-section="profile">
        <h2>You</h2>
        <div className="form-grid">
          <label className="form-row">
            <span className="label">Appearance</span>
            <select className="field" value={preference} onChange={event => appearance.set(preferenceOf(event.target.value))}>
              {appearanceOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </label>
          <label className="form-row">
            <span className="label">Name</span>
            <input className="field" value={userName} placeholder="Your name" onChange={(e) => set({ userName: e.target.value })} onBlur={() => !hub.demo && void hub.rest('/api/user', { name: userName })} />
          </label>
          <label className="form-row">
            <span className="label">Bot groups (comma separated)</span>
            <input className="field" value={groups} onChange={(e) => setGroups(e.target.value)} onBlur={() => void setSections(groups.split(',').map((s) => s.trim()).filter(Boolean)).then(() => say('Groups saved'))} />
          </label>
          {isHostedHubPage() && <>
            <form className="form-row" action="/auth/password" method="get">
              <button className="pill-btn" type="submit">Change website password</button>
            </form>
            <form className="form-row" action="/auth/logout" method="post">
              <button className="pill-btn" type="submit">Sign out of website</button>
            </form>
          </>}
        </div>
      </section>

      <section className="page-section" data-settings-section="notifications">
        <h2>Notifications</h2>
        <p className="page-note-line">
          Each bot notifies you under its own name, including routines and messages it starts on its own. Inside the app a banner appears when you are in another chat.
        </p>
        <NotificationSettings />
      </section>

      <section className="page-section" data-settings-section="agents">
        <h2>Claude and Codex</h2>
        {(section === 'agents' || (desk && group === 'bots')) && <AgentBridgeSettings />}
      </section>

      <section className="page-section" data-settings-section="browser">
        <h2>Browser</h2>
        <BrowserStealth />
      </section>

      <section className="page-section" data-settings-section="chats">
        <h2>Chat history</h2>
        <p className="page-note-line">
          Start every bot with an empty chat. Each conversation is first saved on this PC (GrooveBot/archive) as a readable file, and the bots keep what they stored in memory.
        </p>
        <div className="form-grid">
          <div className="form-row">
            <span className="label">{archiveNote || 'All bots'}</span>
            <button className="pill-btn" disabled={archiving || conn !== 'open'} onClick={archiveAll}>
              {archiving ? 'Archiving…' : 'Archive and clear all chats'}
            </button>
          </div>
        </div>
      </section>

      {hiddenBots.length > 0 && (
        <section className="page-section" data-settings-section="hidden">
          <h2>Hidden bots</h2>
          <div className="form-grid">
            {hiddenBots.map((bot) => (
              <div key={bot.profile} className="form-row">
                <span className="label">{bot.name}</span>
                <button className="pill-btn" onClick={() => void useGroove.getState().updateBot(bot.profile, { hidden: false })}>Show again</button>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="page-section" data-settings-section="about-you">
        <h2>What every bot knows about you</h2>
        <OwnerFacts />
      </section>

      <section className="page-section" data-settings-section="my-profile">
        <h2>Your profile</h2>
        <OwnerProfile />
      </section>

      <section className="page-section" data-settings-section="rules">
        <h2>Instructions for every bot</h2>
        <OwnerRules />
      </section>

      <section className="page-section" data-settings-section="approvals">
        <h2>Approvals</h2>
        <AskRules />
        <AllowRules />
      </section>

      <section className="page-section" data-settings-section="vault">
        <h2>Vault</h2>
        {(section === 'vault' || (desk && group === 'privacy')) && <VaultSettings />}
      </section>

      <section className="page-section" data-settings-section="memory">
        <h2>Memory</h2>
        {(section === 'memory' || (desk && group === 'memory')) && <MemoryKeeperSettings />}
      </section>

      <section className="page-section" data-settings-section="computer">
        <h2>This PC</h2>
        <div className="stat-grid">
          <Stat label="Hub" value={conn === 'demo' ? 'Demo data (no hub)' : conn === 'open' ? `Connected · v${health?.hub ?? ''}` : conn} ok={conn === 'open'} />
          <Stat label="Hermes" value={hermesUp ? (health?.hermes.version.split('·')[0] ?? 'Connected') : (health?.hermes.links[0]?.detail || 'Not connected')} ok={!!hermesUp} />
          <Stat label="PC" value={health ? `${health.hostname} · ${health.os}` : '…'} />
          <Stat label="GPU" value={health?.gpu.name ? `${health.gpu.name} · ${((health.gpu.vramUsedMiB ?? 0) / 1024).toFixed(1)}/${((health.gpu.vramTotalMiB ?? 0) / 1024).toFixed(1)} GB · ${health.gpu.temperatureC}°C` : 'Not detected'} />
          <Stat label="Ollama" value={health?.servers.ollama.up ? `${health.servers.ollama.models?.length ?? 0} models` : 'Not running'} ok={!!health?.servers.ollama.up} />
          {health?.servers.llamacpp && <Stat label="llama.cpp" value={health.servers.llamacpp.up ? `${health.servers.llamacpp.models?.join(', ')}` : 'Not running on :8080'} ok={health.servers.llamacpp.up} />}
        </div>
        <LocalModels />
        <RunawayGuard />
      </section>

      <section className="page-section" data-settings-section="models">
        <h2>Models and API keys</h2>
        <div className="tile-grid">
          {models.map((p) => (
            <div key={p.slug} className="tile">
              <div className="tile-ico">{p.kind === 'local' ? <Cpu size={15} /> : <Cloud size={15} />}</div>
              <div className="tile-text">
                <div className="tile-title">{p.name}</div>
                <div className="tile-desc">{p.models.length ? `${p.models.length} models` : p.kind === 'local' ? 'Not running' : 'No models listed'}</div>
              </div>
              <span className={`state ${p.authenticated && p.models.length ? 'on' : 'off'}`}>{p.authenticated && p.models.length ? <Check size={12} /> : 'Off'}</span>
            </div>
          ))}
        </div>
        <ProviderKey slug="openrouter" />
        <p className="page-note">Pick each bot's model in its details panel. Sign in to more providers with Hermes (for example ChatGPT/Codex).</p>
      </section>

      <section className="page-section" data-settings-section="usage">
        <h2>Usage and costs</h2>
        {(section === 'usage' || (desk && group === 'usage')) && <UsageSettings />}
      </section>

      <section className="page-section" data-settings-section="updates">
        <h2>Updates</h2>
        <div className="page-actions">
          <span className="settings-version">Ghost Bot {__APP_VERSION__}{BETA ? ' Beta' : ''}</span>
          <button className="pill-btn sm" onClick={() => void checkUpdate()}>
            Check for updates
          </button>
          {update && <span className="page-note inline">{update}</span>}
        </div>
        <CodeUpdates />
        <PhoneUpdates />
        <VersionHistory />
      </section>
    </>
  )
  const row = (id: string, label: string, detail?: string, leading?: React.ReactNode) => (
    <button className="phone-setting-row" key={id} aria-label={label} onClick={() => id === 'connectors' ? set({ page: 'connectors' }) : setSection(id)}>
      {leading}
      <span><strong>{label}</strong>{detail && <small>{detail}</small>}</span>
      <ChevronRight size={17} />
    </button>
  )
  const initials = userName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'Y'
  const grouped = (
    <div ref={sheetContent} className="settings-page settings-content" data-settings-active={section || undefined}>
      {section ? <>
        <div className="settings-section-head">
          <button className="icon-btn settings-section-back" onClick={() => setSection('')} aria-label="Back to Settings"><ArrowLeft size={18} /></button>
          <h2 className="settings-section-title">{SECTION_TITLES[section] ?? 'Settings'}</h2>
        </div>
        {content}
      </> : <>
        <div className="phone-settings-list">
          {row('profile', userName.trim() || 'You', 'Appearance, name and bot groups', <span className="settings-initials">{initials}</span>)}
          {row('about-you', 'About you', 'What every bot knows about you')}
          {row('notifications', 'Notifications', 'Alerts on your phone and this PC')}
        </div>
        <h2 className="phone-settings-label">Bots</h2>
        <div className="phone-settings-list">
          {row('rules', 'Instructions for every bot', 'Standing rules all your bots follow')}
          {row('agents', 'Claude and Codex', 'Let Claude Code or Codex send tasks to your bots')}
          {row('memory', 'Memory', 'What bots remember for you')}
          {row('chats', 'Chat history', 'Archive and clear all chats')}
          {hiddenBots.length > 0 && row('hidden', 'Hidden bots')}
        </div>
        <h2 className="phone-settings-label">Models</h2>
        <div className="phone-settings-list">
          {row('models', 'Models and API keys', 'Providers, local models, OpenRouter key')}
          {row('usage', 'Usage and costs', 'Models used and money spent')}
        </div>
        <h2 className="phone-settings-label">Privacy and security</h2>
        <div className="phone-settings-list">
          {row('approvals', 'Approvals', 'When bots ask first')}
          {row('vault', 'Vault', 'Logins, cards and contact info')}
        </div>
        <h2 className="phone-settings-label">System</h2>
        <div className="phone-settings-list">
          {row('computer', 'This PC', health?.hostname)}
          {row('updates', 'About Ghost Bot', `Version ${__APP_VERSION__}${BETA ? ' Beta' : ''} · history`)}
        </div>
      </>}
    </div>
  )
  if (desk) {
    const current = DESK_GROUPS.find((g) => g.id === group) ?? DESK_GROUPS[0]!
    return (
      <div className="settings-desk">
        <nav className="settings-nav" aria-label="Settings sections">
          {DESK_GROUPS.map((g) => (
            <button key={g.id} className={`settings-nav-item${g.id === group ? ' on' : ''}`} aria-current={g.id === group ? 'page' : undefined}
              onClick={() => g.sections ? setGroup(g.id) : set({ page: 'connectors' })}>
              {g.icon}<span>{g.label}</span>
            </button>
          ))}
          <span className="settings-nav-version">Ghost Bot {__APP_VERSION__}{BETA ? ' Beta' : ''}</span>
        </nav>
        <div ref={deskPane} className="settings-pane scroll">
          <h1 className="settings-pane-title">{current.label}</h1>
          <div className="settings-content desk" data-settings-group={current.id}>{content}</div>
        </div>
      </div>
    )
  }
  return embedded ? grouped : <PageShell title="Settings" sub={`Ghost Bot ${__APP_VERSION__}`} settings>{grouped}</PageShell>
}
