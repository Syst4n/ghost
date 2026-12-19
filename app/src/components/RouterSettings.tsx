/** Settings > Routing (KHA-124): the router's name, its switches, dollar caps for pay-per-use bots, and the
 *  dashboard that shows what it did this week. */
import { useEffect, useState } from 'react'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { routerStats, useRouter, type RouterStats } from '../lib/teamRouter'
import { Sauron } from './Sauron'

const FREE = new Set(['openai-codex', 'codex', 'ollama', 'llamacpp', 'custom', 'local', 'nous', 'copilot', 'claude-code', 'anthropic-oauth'])

type Caps = { caps: Record<string, number>; spentToday: Record<string, number> }

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return <button className="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />
}

const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : '0%')

function Dashboard({ stats }: { stats: RouterStats }) {
  return (
    <>
      <div className="stat-grid">
        <div className="router-stat"><span>Messages routed</span><b>{stats.messages}</b></div>
        <div className="router-stat"><span>Strong model</span><b>{pct(stats.deep, stats.messages)}</b></div>
        <div className="router-stat"><span>Asked you</span><b>{stats.asked}</b></div>
        <div className="router-stat"><span>Answered free</span><b>{stats.answeredFree}</b></div>
        <div className="router-stat"><span>Stronger / Change bot</span><b>{stats.stronger} / {stats.changedBot}</b></div>
        <div className="router-stat"><span>Decision time</span><b>{stats.medianMs} ms</b></div>
      </div>
      <div className="form-grid">
        {stats.team.map((t) => {
          const row = stats.bots[t.profile]
          return (
            <div className="form-row" key={t.profile}>
              <span className="label">{t.name}<small className="router-hint">{t.home ? `Main bot: takes what no other bot owns${t.draft ? '' : ` · ${t.job}`}` : t.draft ? 'No job yet: gets tasks by @name only' : t.job}</small></span>
              <span className="router-hint">{row ? `${row.messages} msgs · ${pct(row.deep, row.messages)} strong${row.changed ? ` · ${row.changed} changed` : ''}` : 'no messages'}</span>
            </div>
          )
        })}
      </div>
      <p className="page-note-line">{stats.laya ? 'Local decision model (Laya) is running.' : 'Local decision model is off: rules only.'}
        {stats.team.some((t) => t.draft) ? ' Write each bot a job in Edit Bot so it can be picked by topic.' : ''}</p>
    </>
  )
}

export function RouterSettings() {
  const { settings, load, save } = useRouter()
  const allBots = useGroove((s) => s.bots)
  const bots = allBots.filter((b) => !b.hidden)
  const say = useGroove((s) => s.say)
  const [name, setName] = useState(settings.name)
  const [caps, setCaps] = useState<Caps>({ caps: {}, spentToday: {} })
  const [stats, setStats] = useState<RouterStats | null>(null)
  useEffect(() => { void load() }, [load])
  useEffect(() => setName(settings.name), [settings.name])
  useEffect(() => {
    if (hub.demo) return
    void hub.rest<Caps>('/api/team/caps').then(setCaps).catch(() => {})
    void routerStats(7).then(setStats).catch(() => {})
  }, [])
  const change = (patch: Parameters<typeof save>[0]) => save(patch).catch((e: Error) => say(`Not saved: ${e.message}`))
  const setCap = async (profile: string, value: string) => {
    const dollars = value.trim() ? Number(value) : null
    if (dollars !== null && !(dollars > 0)) return say('A cap is a number of dollars, like 1.50')
    try {
      setCaps(await hub.rest<Caps>('/api/team/caps', { caps: { [profile]: dollars } }))
    } catch (e) {
      say(`Not saved: ${(e as Error).message}`)
    }
  }
  return (
    <>
      <div className="form-grid">
        <label className="form-row">
          <span className="label router-name"><Sauron size={14} label={settings.name} /> Router name</span>
          <input className="field" value={name} maxLength={24} onChange={(e) => setName(e.target.value)}
            onBlur={() => { if (name.trim() && name.trim() !== settings.name) void change({ name: name.trim() }) }} />
        </label>
        <div className="form-row">
          <span className="label">Router on<small className="router-hint">Off: tasks go to your main bot</small></span>
          <Switch on={settings.enabled} label="Router on" onChange={(on) => void change({ enabled: on })} />
        </div>
        <div className="form-row">
          <span className="label">Pick bots by topic<small className="router-hint">Off: @names only, else your main bot</small></span>
          <Switch on={settings.topicLive} label="Pick bots by topic" onChange={(on) => void change({ topicLive: on })} />
        </div>
        <div className="form-row">
          <span className="label">Ask when two bots fit<small className="router-hint">Else it picks the closest fit</small></span>
          <Switch on={settings.askWhenClose} label="Ask when two bots fit" onChange={(on) => void change({ askWhenClose: on })} />
        </div>
      </div>

      <h3 className="usage-h">Daily caps</h3>
      <div className="form-grid">
        {bots.map((b) => {
          const provider = b.model?.provider ?? ''
          const paid = !!provider && !FREE.has(provider)
          const spent = caps.spentToday[b.profile] ?? 0
          const cap = caps.caps[b.profile]
          return (
            <div className="form-row" key={b.profile}>
              <span className="label">{b.name}<small className="router-hint">{paid
                ? `$${spent.toFixed(2)}${cap ? ` of $${cap.toFixed(2)}` : ''} today · ${provider}`
                : `${provider === 'openai-codex' ? 'Codex subscription' : 'Free model'} · no cap`}</small></span>
              {paid && <input className="field router-cap" inputMode="decimal" placeholder="No cap"
                defaultValue={cap ? cap.toFixed(2) : ''} aria-label={`${b.name} daily cap in dollars`}
                onBlur={(e) => void setCap(b.profile, e.target.value)} />}
            </div>
          )
        })}
      </div>

      <h3 className="usage-h">This week</h3>
      {stats ? <Dashboard stats={stats} /> : <p className="page-note-line">No numbers yet.</p>}
    </>
  )
}
