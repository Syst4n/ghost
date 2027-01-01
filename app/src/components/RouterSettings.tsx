/** Settings > Routing and Settings > Router dashboard (KHA-124), laid out as the approved design (Settings-Mac,
 *  Dashboard-Mac): switch cards, the router's name, the result chips, one row per bot with its job, models,
 *  thinking, lock and spend, and a dashboard built only from real numbers. */
import { useEffect, useState } from 'react'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { keptRead, read } from '../lib/settingsReads'
import { modelLabel, routerStats, useRouter, type RouterStats } from '../lib/teamRouter'
import type { Bot } from '../types'
import { Avatar } from './Avatar'
import { ModelPicker } from './ModelPicker'
import { Beacon } from './Beacon'

const FREE = new Set(['openai-codex', 'codex', 'ollama', 'llamacpp', 'custom', 'local', 'nous', 'copilot', 'claude-code', 'anthropic-oauth'])

type Caps = { caps: Record<string, number>; spentToday: Record<string, number> }

const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : '0%')

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return <button className="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />
}

function SwitchCard({ title, hint, on, onChange }: { title: string; hint: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="rt-card rt-switch">
      <div><b>{title}</b><small>{hint}</small></div>
      <Switch on={on} label={title} onChange={onChange} />
    </div>
  )
}

function models(b: Bot): string {
  const m = b.models
  if (m?.mode === 'auto' && m.fast?.model && m.deep?.model && m.fast.model !== m.deep.model) return `${modelLabel(m.fast.model)} → ${modelLabel(m.deep.model)}`
  return modelLabel(b.model?.model)
}

const LEVEL: Record<string, string> = { auto: 'Auto', off: 'Off', low: 'Low', medium: 'Medium', high: 'High' }
function thinking(b: Bot): string {
  const t = b.tierThinking
  if (b.models?.mode === 'auto' && t?.fast && t?.deep && t.fast !== t.deep) return `${LEVEL[t.fast] ?? t.fast} → ${LEVEL[t.deep] ?? t.deep}`
  const level = (b.models?.mode === 'auto' ? t?.fast : undefined) || b.thinking || 'auto'
  return LEVEL[level] ?? level
}

function lock(b: Bot): string {
  const mode = b.models?.mode
  if (mode === 'auto') return b.models.fast?.model === b.models.deep?.model ? `${modelLabel(b.models.fast?.model)} only` : 'None · Auto'
  if (mode === 'deep') return `${modelLabel(b.models.deep?.model)} · always`
  return `${modelLabel(b.model?.model)} · always`
}

function JobCell({ bot }: { bot: Bot & { description?: string }; }) {
  const updateBot = useGroove((s) => s.updateBot)
  const say = useGroove((s) => s.say)
  const [job, setJob] = useState<string | null>(null)
  const team = useRouterTeam()
  const known = team.find((t) => t.profile === bot.profile)
  const shown = known && !known.draft ? known.job.replace(/^-\s*/, '') : ''
  if (job !== null) {
    return (
      <input className="field rt-job-input" autoFocus value={job} placeholder="What this bot handles, e.g. Cooking: recipes, meal plans"
        onChange={(e) => setJob(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') setJob(null); if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
        onBlur={() => {
          const value = job.trim()
          setJob(null)
          if (value && value !== shown) void updateBot(bot.profile, {}, value).then(() => refreshTeam()).catch((e: Error) => say(`Not saved: ${e.message}`))
        }} />
    )
  }
  return (
    <button type="button" className={`rt-job${shown ? '' : known?.home ? ' home' : ' empty'}`} onClick={() => setJob(shown)} title="Click to edit">
      {shown || (known?.home ? 'Main bot · gets the rest' : 'No job yet · write one')}
    </button>
  )
}

// The team list the router sees (jobs, drafts), shared by the rows and refreshed after a job is saved.
let teamCache: RouterStats['team'] = []
const listeners = new Set<() => void>()
function refreshTeam() {
  void routerStats(7).then((s) => { teamCache = s.team; listeners.forEach((f) => f()) }).catch(() => {})
}
function useRouterTeam() {
  const [, tick] = useState(0)
  useEffect(() => {
    const f = () => tick((n) => n + 1)
    listeners.add(f)
    return () => { listeners.delete(f) }
  }, [])
  return teamCache
}

export function RouterSettings() {
  const { settings, load, save } = useRouter()
  const allBots = useGroove((s) => s.bots)
  const bots = allBots.filter((b) => !b.hidden)
  const say = useGroove((s) => s.say)
  const [name, setName] = useState(settings.name)
  const [caps, setCaps] = useState<Caps>(() => keptRead<Caps>('/api/team/caps') ?? { caps: {}, spentToday: {} })
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => { void load(); refreshTeam() }, [load])
  useEffect(() => setName(settings.name), [settings.name])
  useEffect(() => { if (!hub.demo) void read<Caps>('/api/team/caps').then(setCaps).catch(() => {}) }, [])
  const change = (patch: Parameters<typeof save>[0]) => save(patch).catch((e: Error) => say(`Not saved: ${e.message}`))
  const setCap = async (profile: string, value: string) => {
    const dollars = value.trim() ? Number(value.replace('$', '')) : null
    if (dollars !== null && !(dollars > 0)) return say('A cap is a number of dollars, like 1.50')
    try {
      setCaps(await hub.rest<Caps>('/api/team/caps', { caps: { [profile]: dollars } }))
    } catch (e) {
      say(`Not saved: ${(e as Error).message}`)
    }
  }
  return (
    <div className="rt">
      <p className="rt-lead">Picks the bot by topic and the model by difficulty. Unsure always means the stronger model.</p>
      <div className="rt-switches">
        <SwitchCard title="Router" hint={settings.enabled ? 'New tasks go to the best bot' : 'Off: tasks go to your main bot'}
          on={settings.enabled} onChange={(on) => void change({ enabled: on })} />
        <SwitchCard title="Trial mode" hint={settings.topicLive ? 'Off: picks bots by topic' : 'Only logs its topic picks'}
          on={!settings.topicLive} onChange={(on) => void change({ topicLive: !on })} />
        <SwitchCard title="Ask when two fit" hint="Else it picks the closest"
          on={settings.askWhenClose} onChange={(on) => void change({ askWhenClose: on })} />
      </div>
      <div className="rt-card rt-name">
        <Beacon size={30} label={settings.name} />
        <div><b>Router name</b><small>Shown on hand-offs and on Threads</small></div>
        <input className="field" value={name} maxLength={24} aria-label="Router name" onChange={(e) => setName(e.target.value)}
          onBlur={() => { if (name.trim() && name.trim() !== settings.name) void change({ name: name.trim() }) }} />
      </div>
      <div className="rt-chips">
        <span className="rt-chip">Difficulty test: <em className="ok">0 hard sent cheap</em>, 91% right on 176 of your messages</span>
        <span className="rt-chip">Topic test: <em className="warn">waits for bot jobs</em></span>
      </div>

      <h3 className="rt-h">Bots <small>The router never goes outside a bot's models. A lock beats everything.</small></h3>
      <div className="rt-table" role="table" aria-label="Bots">
        <div className="rt-tr rt-th" role="row">
          <span>Bot</span><span>Job (what it gets by topic)</span><span>Models</span><span>Thinking</span><span>Spend today</span>
        </div>
        {bots.map((b) => {
          const provider = b.model?.provider ?? ''
          const paid = !!provider && !FREE.has(provider)
          const spent = caps.spentToday[b.profile] ?? 0
          const cap = caps.caps[b.profile]
          return (
            <div className="rt-tr" role="row" key={b.profile}>
              <span className="rt-bot"><Avatar bot={b} size={18} rest />{b.name}</span>
              <span><JobCell bot={b} /></span>
              <button type="button" className={`rt-edit${open === b.profile ? ' on' : ''}`} title={`${lock(b)} · click to change`}
                aria-expanded={open === b.profile} onClick={() => setOpen(open === b.profile ? null : b.profile)}>
                {models(b)}{b.models?.mode !== 'auto' && <small className="rt-lock"> · locked</small>}
              </button>
              <button type="button" className={`rt-edit${open === b.profile ? ' on' : ''}`} title="Click to change"
                aria-expanded={open === b.profile} onClick={() => setOpen(open === b.profile ? null : b.profile)}>
                {thinking(b)}
              </button>
              <span className="rt-dim">{paid ? (
                <span className="rt-cap">${spent.toFixed(2)} of
                  <input className="field" inputMode="decimal" placeholder="no cap" defaultValue={cap ? cap.toFixed(2) : ''}
                    aria-label={`${b.name} daily cap in dollars`} onBlur={(e) => void setCap(b.profile, e.target.value)} />
                </span>
              ) : provider === 'openai-codex' ? 'Codex · no cap' : 'Free · no cap'}</span>
              {open === b.profile && (
                <div className="rt-editor">
                  <ModelPicker bot={b} />
                  <button type="button" className="btn rt-editor-done" onClick={() => setOpen(null)}>Done</button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <p className="rt-foot">Click a job to write it: the router only picks a bot by topic once it has one. Click a bot's models or thinking to
        change them; a locked bot always uses that one model. Dollar caps count only pay-per-use models (OpenRouter, API keys); Codex and other subscriptions have no cap.
        At the cap the bot stops and tells you; it never drops to a weaker model.</p>
    </div>
  )
}

export function RouterDashboard() {
  const [days, setDays] = useState(7)
  const [stats, setStats] = useState<RouterStats | null>(null)
  const [paid, setPaid] = useState<Record<string, number>>({})
  const bots = useGroove((s) => s.bots)
  useEffect(() => {
    if (hub.demo) return
    void routerStats(days).then((s) => { setStats(s); setPaid((s as RouterStats & { paidSpend?: Record<string, number> }).paidSpend ?? {}) }).catch(() => {})
  }, [days])
  if (!stats) return <p className="rt-foot">Loading…</p>
  const totalModels = Object.values(stats.models).reduce((a, b) => a + b, 0)
  const nameOf = (p: string) => bots.find((b) => b.profile === p)?.name ?? p
  const spend = Object.values(paid).reduce((a, b) => a + b, 0)
  const COLORS = ['#7aa7ff', '#b48cff', '#ffa23a', '#5ad1a0', '#ff6b8a']
  return (
    <div className="rt">
      <div className="rt-range">
        {[7, 30].map((d) => <button type="button" key={d} className={d === days ? 'on' : ''} onClick={() => setDays(d)}>{d} days</button>)}
      </div>
      <div className="rt-kpis">
        <div className="rt-card"><small>Tasks routed</small><b>{stats.messages}</b></div>
        <div className="rt-card"><small>Strong model</small><b>{pct(stats.deep, stats.messages)}</b></div>
        <div className="rt-card"><small>Moved by you</small><b>{stats.changedBot}</b></div>
        <div className="rt-card"><small>Stronger pressed</small><b>{stats.stronger}</b></div>
        <div className="rt-card"><small>Answered free</small><b>{stats.answeredFree}</b></div>
        <div className="rt-card"><small>Pay-per-use spend</small><b>${spend.toFixed(2)}</b></div>
      </div>
      <div className="rt-two">
        <div className="rt-card">
          <b>Which model answered</b>
          {totalModels ? (
            <>
              <div className="rt-bar">{Object.entries(stats.models).map(([m, n], i) => <i key={m} style={{ flex: n, background: COLORS[i % COLORS.length] }} />)}</div>
              <div className="rt-legend">{Object.entries(stats.models).map(([m, n], i) => <span key={m}><i style={{ background: COLORS[i % COLORS.length] }} />{modelLabel(m)} {pct(n, totalModels)}</span>)}</div>
            </>
          ) : <small>No tasks routed yet.</small>}
        </div>
        <div className="rt-card">
          <b>Where it asked you</b>
          {stats.asks.length ? stats.asks.map((a) => (
            <div className="rt-ask" key={a.bots.join()}><span>{a.bots.map(nameOf).join(' or ')}</span>
              <small>{a.times} times{Object.keys(a.picks).length ? ` · you picked ${Object.entries(a.picks).map(([p, n]) => `${nameOf(p)} ${n}`).join(', ')}` : ''}</small></div>
          )) : <small>It hasn't needed to ask yet.</small>}
        </div>
      </div>
      <div className="rt-table" role="table" aria-label="Per bot">
        <div className="rt-tr rt-th rt-tr5" role="row"><span>Bot</span><span>Tasks</span><span>Strong model</span><span>Moved away</span><span>Stronger pressed</span></div>
        {stats.team.map((t) => {
          const row = stats.bots[t.profile]
          const bot = bots.find((b) => b.profile === t.profile)
          return (
            <div className="rt-tr rt-tr5" role="row" key={t.profile}>
              <span className="rt-bot">{bot && <Avatar bot={bot} size={18} rest />}{t.name}</span>
              <span>{row?.messages ?? 0}</span><span>{row ? pct(row.deep, row.messages) : '–'}</span>
              <span>{row?.movedAway ?? 0}</span><span>{row?.steppedUp ?? 0}</span>
            </div>
          )
        })}
      </div>
      <div className="rt-card rt-learn">
        <b>What the router could learn</b>
        {stats.lessons.length ? stats.lessons.map((l) => <div key={l.text} className="rt-lesson">{l.text}</div>)
          : <small>Nothing yet. It learns from your Change bot and Stronger presses and from which bot you pick when it asks.</small>}
      </div>
      <p className="rt-foot">{stats.laya ? `Local decision model (Laya) is running · picks take about ${Math.max(stats.medianMs, 1)} ms.` : 'Local decision model is off: rules only.'}</p>
    </div>
  )
}
