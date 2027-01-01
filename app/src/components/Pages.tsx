import { useSyncExternalStore } from 'react'
import { appearance } from '../lib/webAppearance'
import { appearanceOptions, preferenceOf } from '../lib/appearance'
import { HomeBotSetting } from './HomeBotSetting'
import { ConnectorsPage } from './ConnectorsPage'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { ArrowLeft, Activity, Bell, BarChart3, Check, ChevronRight, Cloud, Cpu, Info, Monitor, Plus, Puzzle, Route, Search, Settings, Shield, ShieldCheck, ShoppingCart, SlidersHorizontal, Sparkles, Trash2, User, Wrench, X } from 'lucide-react'
import { Dialog } from './NewBotDialog'
import type { Skill } from '../types'
import { hub, isHostedHubPage, isTauri, isWindowsDesktop, computerWord } from '../lib/hub'
import { keepRead, keptRead, read, readAhead } from '../lib/settingsReads'
import { groupSkills, skillCount, skillOn, skillTitle } from '../lib/skills'
import { AboutYou } from './AboutYou'
import { LineList } from './LineList'
import { RULE_IDEAS } from '../lib/knowledge'
import { useGroove } from '../lib/store'
import { usePhoneBackDismiss } from '../lib/phoneBack'
import { Avatar } from './Avatar'
import { NotificationSettings } from './NotificationSettings'
import { VaultSettings } from './Vault'
import { MemoryKeeperSettings } from './MemoryKeeper'
import { BrowserStealth } from './BrowserStealth'
import { OpenBrowsers } from './OpenBrowsers'
import { UsageSettings } from './UsageSettings'
import { RestartCard } from './RestartCard'
import { PermissionsSettings } from './Permissions'
import { BuyerSettings } from './BuyerSettings'
import { Subscriptions, useSubscriptions } from './Subscriptions'
import { keysToShow } from '../lib/plans'
import { RouterDashboard, RouterSettings } from './RouterSettings'
import { AppUpdateSettings } from './AppUpdates'
import { AgentBridgeSettings } from './AgentBridge'
import { MacSettings, hasMacSettings } from './MacSettings'
import type { Bot } from '../types'
import { BETA, RELEASES } from '../lib/releases'
import { keySavedText, keyStatusText, type ProviderKeyInfo, type ProviderKeySaved } from '../lib/providerKey'
import { ask } from '../lib/ask'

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
  const groups = useMemo(() => groupSkills(skills ?? [], bot?.name ?? 'This bot', q), [skills, q, bot?.name])
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState('')
  const turn = async (key: string, names: string[], on: boolean) => {
    setBusy(key)
    try {
      const r = await hub.rest<{ skills: Skill[] }>('/api/skills/toggle', { profile, names, on })
      useGroove.setState((st) => ({ skills: { ...st.skills, [profile]: r.skills } }))
    } catch (e) { useGroove.getState().say((e as Error).message) } finally { setBusy('') }
  }
  return (
    <PageShell title="Skills" sub="Step-by-step instructions a bot follows for a kind of job. Turn off what a bot doesn't need: it answers with less to read."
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
          <Sparkles size={14} /> Teach {bot?.name ?? 'this bot'} a skill
        </button>
        <button className="pill-btn sm" onClick={() => askBot(bot, 'Install the skill from this link: ')}>
          Install from a link
        </button>
      </div>
      {!skills && <div className="empty-note">Loading skills…</div>}
      {skills && !groups.length && <div className="empty-note">No skills match.</div>}
      {groups.map((g) => {
        // What the bot learned is open; what came with Hermes is folded until you look for something.
        const shut = folded[g.id] ?? (!g.own && !q.trim())
        const anyOn = g.skills.some(skillOn)
        return (
          <section key={g.id} className="page-section skill-group">
            <div className="skill-group-head">
              <button type="button" aria-expanded={!shut} onClick={() => setFolded((f) => ({ ...f, [g.id]: !shut }))}>
                <ChevronRight size={16} className={shut ? '' : 'open'} /><strong>{g.title}</strong><small>{skillCount(g.skills)}</small>
              </button>
              {!g.own && <button type="button" className={`switch${busy === g.id ? ' busy' : ''}`} role="switch" aria-checked={anyOn} aria-label={`All of ${g.title}`} disabled={!!busy}
                onClick={() => void turn(g.id, g.skills.map((s) => s.name), !anyOn)} />}
            </div>
            {!shut && <>
              {g.note && <p className="page-note-line">{g.note}</p>}
              <div className="card card-list skill-list">
                {g.skills.map((s) => (
                  <div key={s.path || s.name} className={`skill-row${skillOn(s) ? '' : ' off'}`}>
                    <button type="button" onClick={() => setOpen(s)}><strong>{skillTitle(s.name)}</strong><small>{s.description || 'No description'}</small></button>
                    <button type="button" className={`switch${busy === s.name ? ' busy' : ''}`} role="switch" aria-checked={skillOn(s)} aria-label={`${skillTitle(s.name)} for ${bot?.name ?? 'this bot'}`} disabled={!!busy}
                      onClick={() => void turn(s.name, [s.name], !skillOn(s))} />
                  </div>
                ))}
              </div>
            </>}
          </section>
        )
      })}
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
    if (!await ask(`Delete the skill “${skill.name}”? This removes its folder for good.`, { confirm: 'Delete', danger: true })) return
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
  const first = keptRead<Record<string, string[]>>(path)?.[field]?.join('\n')
  const [text, setText] = useState<string | null>(first ?? null)
  const [saved, setSaved] = useState(first ?? '')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    read<Record<string, string[]>>(path).then((r) => { const t = (r[field] ?? []).join('\n'); setText((now) => (now === null || now === first ? t : now)); setSaved(t) }).catch(() => setText((now) => now ?? ''))
  }, [path, field])
  const save = async () => {
    if (text === null) return
    setBusy(true)
    try {
      const items = text.split('\n').map((l) => l.replace(/^[-•]\s*/, '').trim()).filter(Boolean)
      const r = await hub.rest<Record<string, string[]>>(path, { [field]: items })
      const t = (r[field] ?? items).join('\n')
      keepRead(path, r[field] ? r : { [field]: items })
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

/** How every bot should behave, a line each, with a few ideas to add by a click. */
function OwnerRules() {
  const was = keptRead<{ rules: string[] }>('/api/owner-rules')?.rules
  const [saved, setSaved] = useState<string[] | null>(was ?? null)
  const [lines, setLines] = useState<string[]>(was ?? [])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    read<{ rules: string[] }>('/api/owner-rules').then((r) => { setSaved(r.rules ?? []); if (!was) setLines(r.rules ?? []) }, () => {})
  }, [])
  const save = async () => {
    setBusy(true)
    try {
      const rules = lines.map((l) => l.trim()).filter(Boolean)
      const r = await hub.rest<{ rules: string[] }>('/api/owner-rules', { rules })
      keepRead('/api/owner-rules', { rules: r.rules ?? rules })
      setSaved(r.rules ?? rules)
      setLines(r.rules ?? rules)
      useGroove.getState().say('Saved. Every bot follows it from its next message.')
    } catch (e) { useGroove.getState().say(`Not saved: ${(e as Error).message}`) } finally { setBusy(false) }
  }
  const ideas = RULE_IDEAS.filter((r) => !lines.includes(r))
  const changed = !!saved && lines.join('\n') !== saved.join('\n')
  return (
    <div className="about-you">
      <p className="page-note-line">How all bots talk and work: language, tone, times, what to avoid. One thing per line. A single bot's job is on its own page; facts about you are in About you.</p>
      <LineList lines={lines} onChange={setLines} label="Instructions for every bot" placeholder="Keep answers short." disabled={busy || !saved} />
      {saved && ideas.length > 0 && <div className="rule-ideas"><span>Ideas</span>{ideas.map((r) => <button key={r} type="button" onClick={() => setLines([...lines, r])}><Plus size={13} /> {r}</button>)}</div>}
      {changed && <div className="save-bar on"><span>Not saved yet</span><button className="pill-btn" disabled={busy} onClick={() => setLines(saved!)}>Undo</button><button className="pill-btn primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button></div>}
    </div>
  )
}

/** A provider's API key, typed here and never in a chat. The hub hands it to every bot's Hermes and never shows it again. */
function ProviderKey({ slug }: { slug: string }) {
  const [info, setInfo] = useState<ProviderKeyInfo | null>(() => keptRead<ProviderKeyInfo>(`/api/providers/key?slug=${slug}`) ?? null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const load = () => read<ProviderKeyInfo>(`/api/providers/key?slug=${slug}`).then(setInfo).catch(() => setInfo(null))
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

/** Subscriptions (ChatGPT, Gemini, Claude) and then the API keys (Claude, Gemini, OpenRouter). */
function ModelSources() {
  const plans = useSubscriptions()
  if (hub.demo) return <Subscriptions {...plans} />
  return (
    <>
      <Subscriptions {...plans} />
      {keysToShow(plans.info).map((slug) => <ProviderKey key={slug} slug={slug} />)}
    </>
  )
}

interface LocalModelRow { name: string; sizeVram: number; size: number; expiresAt?: string | null; busy: string[] }

/** Local models in GPU memory: who is using them, when they free the GPU, and a button to free it now. */
function LocalModels() {
  const bots = useGroove((s) => s.bots)
  const [rows, setRows] = useState<LocalModelRow[] | null>(() => keptRead<{ loaded: LocalModelRow[] }>('/api/local-models')?.loaded ?? null)
  const [hold, setHold] = useState('30m')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => read<{ loaded: LocalModelRow[]; hold: string }>('/api/local-models')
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
  const [view, setView] = useState<Runaway | null>(() => keptRead<Runaway>('/api/runaway') ?? null)
  const bots = useGroove((s) => s.bots)
  const load = () => read<Runaway>('/api/runaway').then(setView).catch(() => setView(null))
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

/** The logo, the version with its Beta label, and what each version brought (same list as the iPhone). */
function VersionHistory() {
  return (
    <div className="version-history">
      <div className="version-hero">
        <img src="/icon.svg" alt="" width={56} height={56} />
        <div>
          <div className="tile-title">Ghost Bot {__APP_VERSION__} {BETA && <span className="beta-badge">BETA</span>}</div>
          <div className="tile-desc">Version history</div>
        </div>
      </div>
      {RELEASES.map((r) => (
        <div key={r.version} className="version-row">
          <div className="version-row-head"><strong>{r.version}</strong>{r.version === __APP_VERSION__ && <small>This {computerWord()}</small>}<span>{r.date}</span></div>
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

// Groups as on the iPhone (Owner, 8 Dec 2026: "group the settings the same way as the phone"): you, Customize Bots,
// then General, Usage and Costs, Notifications, Connectors and Plugins, Privacy and Security, Models and API Keys,
// This PC and About. Section ids stay the same so deep links keep working; a group shows its sections as cards.
type SettingsGroup = { id: string; label: string; icon: React.ReactNode; sections?: string[]; block?: number }
const SETTINGS_GROUPS: SettingsGroup[] = [
  { id: 'you', label: 'You', icon: <User size={16} />, sections: ['profile', 'about-you'], block: 0 },
  { id: 'bots', label: 'Customize Bots', icon: <SlidersHorizontal size={16} />, sections: ['rules', 'memory', 'agents', 'chats', 'hidden'], block: 1 },
  { id: 'routing', label: 'Routing', icon: <Route size={16} />, sections: ['routing'] },
  { id: 'router-dashboard', label: 'Router dashboard', icon: <Activity size={16} />, sections: ['router-dashboard'] },
  { id: 'general', label: 'General', icon: <Settings size={16} />, sections: ['appearance'], block: 2 },
  { id: 'usage', label: 'Usage and Costs', icon: <BarChart3 size={16} />, sections: ['usage'] },
  { id: 'buyer', label: 'Buyer', icon: <ShoppingCart size={16} />, sections: ['buyer'] },
  { id: 'notifications', label: 'Notifications', icon: <Bell size={16} />, sections: ['notifications'] },
  { id: 'connectors', label: 'Connectors and Plugins', icon: <Puzzle size={16} /> },
  { id: 'permissions', label: 'Permissions', icon: <ShieldCheck size={16} />, sections: ['permissions', 'approvals'] },
  { id: 'privacy', label: 'Privacy and Security', icon: <Shield size={16} />, sections: ['vault', 'browser'] },
  { id: 'models', label: 'Models and API Keys', icon: <Cpu size={16} />, sections: ['models', 'local-models'] },
  { id: 'computer', get label() { return `This ${computerWord()}` }, icon: <Monitor size={16} />, sections: ['computer'] },
  { id: 'updates', label: 'About Ghost Bot', icon: <Info size={16} />, sections: ['updates'] },
]
/** Sections named like their page: the page's own title is enough. */
const SAME_TITLE = new Set(['notifications', 'usage', 'vault', 'routing', 'router-dashboard', 'computer', 'models'])
/** The group that holds a section, for links that name a section (Settings opened at Usage, say). */
const groupOf = (section?: string) => SETTINGS_GROUPS.find((g) => g.id === section || g.sections?.includes(section ?? ''))

export function SettingsModal({ onClose, initialSection }: { onClose: () => void; initialSection?: 'usage' | 'connectors' }) {
  const reduce = useReducedMotion() || (initialSection === 'connectors' && isTauri() && isWindowsDesktop())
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
        <SettingsPage desk initialSection={initialSection} />
      </motion.div>
    </motion.div>
  )
}

export function SettingsPage({ embedded = false, desk = false, initialSection }: { embedded?: boolean; desk?: boolean; initialSection?: 'usage' | 'connectors' }) {
  const preference = useSyncExternalStore(appearance.subscribe, appearance.get)
  // Phones open a group from the list (section); the PC shows one group beside the list (group).
  const [section, setSection] = useState<string>(desk ? '' : groupOf(initialSection)?.id ?? '')
  const [group, setGroup] = useState<string>(groupOf(initialSection)?.id ?? 'you')
  const deskPane = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const pane = deskPane.current
    if (!pane) return
    pane.scrollTop = 0
    // The chosen group's cards fade in instead of popping (Owner asked for smooth switches, 8 Dec 2026).
    if (!(desk && group === 'connectors' && isTauri() && isWindowsDesktop()) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      pane.querySelector('.settings-content')?.animate?.([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(0.2, 0, 0, 1)' })
    }
  }, [group])
  const openGroup = SETTINGS_GROUPS.find((g) => g.id === (desk ? group : section))
  /** The sections on screen now: the open group's. Everything else in Settings stays hidden (and unloaded). */
  const shown = new Set(openGroup?.sections ?? [])
  // A group's sections show in the group's order (the iPhone's), whatever their order in the code below.
  const sec = (id: string) => ({ className: 'page-section', 'data-settings-section': id, 'data-shown': shown.has(id) || undefined, 'data-same-title': SAME_TITLE.has(id) || undefined,
    style: shown.has(id) ? { order: openGroup!.sections!.indexOf(id) } : undefined })
  const sheetContent = useRef<HTMLDivElement>(null)
  usePhoneBackDismiss(embedded && Boolean(section), () => setSection(''))
  useLayoutEffect(() => {
    const scroll = sheetContent.current?.closest('.sheet-content, .page-body')
    if (scroll) scroll.scrollTop = 0
  }, [section])
  const health = useGroove((s) => s.health)
  const models = useGroove((s) => s.models)
  const userName = useGroove((s) => s.userName)
  const conn = useGroove((s) => s.conn)
  const set = useGroove((s) => s.set)
  const say = useGroove((s) => s.say)
  const allBots = useGroove((state) => state.bots)
  const hiddenBots = allBots.filter((bot) => bot.hidden)
  useEffect(() => {
    void useGroove.getState().loadHealth()
    void useGroove.getState().loadModels()
    readAhead()
  }, [])

  const [archiving, setArchiving] = useState(false)
  const [archiveNote, setArchiveNote] = useState('')
  const archiveAll = async () => {
    if (!await ask('Archive every chat to this computer and then clear them all? The bots keep their memory.', { confirm: 'Archive and clear' })) return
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

  const hermesUp = health?.hermes.links.some((l) => l.state === 'connected')

  const content = (
    <>
      <section {...sec('profile')}>
        <h2>Profile</h2>
        <div className="form-grid">
          <label className="form-row">
            <span className="label">Name</span>
            <input className="field" value={userName} placeholder="Your name" onChange={(e) => set({ userName: e.target.value })} onBlur={() => !hub.demo && void hub.rest('/api/user', { name: userName })} />
          </label>
          <div className="form-row">
            <span className="label">Time zone</span>
            <span className="settings-value">{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
          </div>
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

      <section {...sec('appearance')}>
        <h2>Appearance</h2>
        <div className="form-grid">
          <label className="form-row">
            <span className="label">Light or dark</span>
            <select className="field" value={preference} onChange={event => appearance.set(preferenceOf(event.target.value))}>
              {appearanceOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </label>
          <HomeBotSetting />
        </div>
      </section>

      <section {...sec('notifications')}>
        <h2>Notifications</h2>
        <p className="page-note-line">
          Each bot notifies you under its own name, including routines and messages it starts on its own. Inside the app a banner appears when you are in another chat.
        </p>
        <NotificationSettings />
      </section>

      <section {...sec('agents')}>
        <h2>Claude and Codex</h2>
        {shown.has('agents') && <AgentBridgeSettings />}
      </section>

      <section {...sec('browser')}>
        <h2>Bots' browser</h2>
        <BrowserStealth />
        {shown.has('browser') && <OpenBrowsers />}
      </section>

      <section {...sec('chats')}>
        <h2>Chat history</h2>
        <p className="page-note-line">
          Start every bot with an empty chat. Each conversation is first saved on this {computerWord()} (GrooveBot/archive) as a readable file, and the bots keep what they stored in memory.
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
        <section {...sec('hidden')}>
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

      <section {...sec('about-you')}>
        <h2>About you</h2>
        {shown.has('about-you') && <AboutYou />}
      </section>

      <section {...sec('routing')} className="page-section router-sec">
        <h2>Routing</h2>
        {shown.has('routing') && <RouterSettings />}
      </section>

      <section {...sec('router-dashboard')} className="page-section router-sec">
        <h2>Router dashboard</h2>
        {shown.has('router-dashboard') && <RouterDashboard />}
      </section>

      <section {...sec('rules')}>
        <h2>Instructions for every bot</h2>
        <OwnerRules />
      </section>

      <section {...sec('permissions')}>
        <h2>What each bot may do without asking</h2>
        {shown.has('permissions') && <PermissionsSettings />}
      </section>

      <section {...sec('approvals')}>
        <h2>Your own rules for every bot</h2>
        <AskRules />
        <AllowRules />
      </section>

      <section {...sec('vault')}>
        <h2>Vault</h2>
        {shown.has('vault') && <VaultSettings />}
      </section>

      <section {...sec('memory')}>
        <h2>What bots know</h2>
        {shown.has('memory') && <MemoryKeeperSettings />}
      </section>

      <section {...sec('computer')}>
        <h2>This {computerWord()}</h2>
        <div className="stat-grid">
          <Stat label="Hub" value={conn === 'demo' ? 'Demo data (no hub)' : conn === 'open' ? `Connected · v${health?.hub ?? ''}` : conn} ok={conn === 'open'} />
          <Stat label="Hermes" value={hermesUp ? (health?.hermes.version.split('·')[0] ?? 'Connected') : (health?.hermes.links[0]?.detail || 'Not connected')} ok={!!hermesUp} />
          <Stat label={computerWord()} value={health ? `${health.hostname} · ${health.os}` : '…'} />
          <Stat label="GPU" value={health?.gpu.name ? `${health.gpu.name} · ${((health.gpu.vramUsedMiB ?? 0) / 1024).toFixed(1)}/${((health.gpu.vramTotalMiB ?? 0) / 1024).toFixed(1)} GB · ${health.gpu.temperatureC}°C` : 'Not detected'} />
          <Stat label="Ollama" value={health?.servers.ollama.up ? `${health.servers.ollama.models?.length ?? 0} models` : 'Not running'} ok={!!health?.servers.ollama.up} />
          {health?.servers.llamacpp && <Stat label="llama.cpp" value={health.servers.llamacpp.up ? `${health.servers.llamacpp.models?.join(', ')}` : 'Not running on :8080'} ok={health.servers.llamacpp.up} />}
        </div>
        {hasMacSettings() && <MacSettings />}
        {shown.has('computer') && <RestartCard />}
        <RunawayGuard />
      </section>

      <section {...sec('models')}>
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
        <ModelSources />
        <p className="page-note">Pick each bot's model in its details panel.</p>
      </section>

      <section {...sec('local-models')}>
        <h2>Local models</h2>
        <LocalModels />
      </section>

      <section {...sec('usage')}>
        <h2>Usage and costs</h2>
        {shown.has('usage') && <UsageSettings />}
      </section>

      <section {...sec('buyer')}>
        <h2>Buyer: limits and orders</h2>
        {shown.has('buyer') && <BuyerSettings />}
      </section>

      <section {...sec('updates')}>
        <h2>Updates</h2>
        {shown.has('updates') && <AppUpdateSettings />}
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
  const label = (g: SettingsGroup) => (g.id === 'you' ? userName.trim() || 'You' : g.label)
  // The same three blocks as the iPhone: you, Customize Bots, then everything else.
  const blocks = [0, 1, 2].map((b) => SETTINGS_GROUPS.filter((g, i) => (g.block ?? SETTINGS_GROUPS.slice(0, i).reverse().find((x) => x.block !== undefined)?.block) === b))
  const DETAIL: Record<string, string | undefined> = {
    you: 'Name, about you',
    bots: 'Rules, memory, Claude and Codex, hidden bots',
    computer: health?.hostname,
    updates: `Version ${__APP_VERSION__}${BETA ? ' Beta' : ''} · history`,
  }
  const grouped = (
    <div ref={sheetContent} className="settings-page settings-content" data-settings-active={section || undefined}
      data-settings-many={(openGroup?.sections?.length ?? 0) > 1 || undefined}>
      {section ? <>
        <div className="settings-section-head">
          <button className="icon-btn settings-section-back" onClick={() => setSection('')} aria-label="Back to Settings"><ArrowLeft size={18} /></button>
          <h2 className="settings-section-title">{openGroup ? label(openGroup) : 'Settings'}</h2>
        </div>
        {content}
      </> : <>
        {blocks.map((list, b) => (
          <div key={b} className="phone-settings-list">
            {list.map((g) => row(g.id, label(g), DETAIL[g.id], g.id === 'you' ? <span className="settings-initials">{initials}</span> : undefined))}
          </div>
        ))}
      </>}
    </div>
  )
  if (desk) {
    const current = openGroup ?? SETTINGS_GROUPS[0]!
    return (
      <div className="settings-desk">
        <nav className="settings-nav" aria-label="Settings sections">
          {SETTINGS_GROUPS.map((g, i) => (
            <Fragment key={g.id}>
              {i > 0 && g.block !== undefined && <span className="settings-nav-gap" aria-hidden />}
              <button className={`settings-nav-item${g.id === group ? ' on' : ''}`} aria-current={g.id === group ? 'page' : undefined}
                onClick={() => setGroup(g.id)}>
                {/* One highlight that slides to the group you pick. */}
                {g.id === group && <motion.span layoutId="settings-nav" className="settings-nav-bg" transition={{ type: 'spring', stiffness: 520, damping: 44 }} />}
                {g.id === 'you' ? <span className="settings-nav-initials">{initials}</span> : g.icon}<span>{label(g)}</span>
              </button>
            </Fragment>
          ))}
          <span className="settings-nav-version">Ghost Bot {__APP_VERSION__}{BETA ? ' Beta' : ''}</span>
        </nav>
        <div ref={deskPane} className={`settings-pane scroll${current.id === 'connectors' ? ' conn-pane' : ''}`}>
          <h1 className="settings-pane-title">{label(current)}</h1>
          {/* Connectors and Plugins opens in this same pane like every other group, with the list still beside it
              (Owner, 9 Dec 2026: on the PC it used to swap Settings for a second, differently sized window). */}
          {current.id === 'connectors'
            ? <div className="settings-content settings-conn" data-settings-group="connectors"><ConnectorsPage card inSettings /></div>
            : <div className="settings-content desk" data-settings-group={current.id}>{content}</div>}
        </div>
      </div>
    )
  }
  return embedded ? grouped : <PageShell title="Settings" sub={`Ghost Bot ${__APP_VERSION__}`} settings>{grouped}</PageShell>
}
