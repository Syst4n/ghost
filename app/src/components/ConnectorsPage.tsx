import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, ExternalLink, Loader2, Plus, Search, Trash2, Wrench, X } from 'lucide-react'
import { hub, isTauri, computerWord } from '../lib/hub'
import { openExternal } from '../lib/open'
import { useGroove } from '../lib/store'
import { keptRead, read } from '../lib/settingsReads'
import { logoPath, logoSite, whoLine, type WhoHas } from '../lib/connectors'
import { Avatar } from './Avatar'
import { PageShell } from './Pages'
import { ConnectorSetup, type Setup } from './ConnectorSetup'
import type { ConnectorsData } from '../types'

type Tab = 'connected' | 'plugins' | 'services' | 'mcp' | 'tools'
type Authorization = { operation?: string; connectUrl?: string; state?: string; settled: boolean; detail?: string }

function Switch({ on, busy, onChange, label }: { on: boolean; busy?: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className={`switch${busy ? ' busy' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => !busy && onChange(!on)} />
}

/** Every connector and plugin once, with the bots that use it. Open one to switch it off for some of them (Owner, 1 Jan 2027). */
function SharedSummary({ onChanged }: { onChanged: (profile: string) => void }) {
  const bots = useGroove((s) => s.bots)
  const say = useGroove((s) => s.say)
  const [rows, setRows] = useState<WhoHas[] | null>(() => keptRead<{ connectors?: WhoHas[] }>('/api/connectors/overview')?.connectors ?? null)
  const [open, setOpen] = useState('')
  const [busy, setBusy] = useState('')
  const load = () => read<{ connectors?: WhoHas[] }>('/api/connectors/overview').then((d) => setRows(d.connectors ?? []), () => setRows([]))
  useEffect(() => { void load() }, [])
  const nameOf = (p: string) => bots.find((b) => b.profile === p)?.name ?? p
  const turn = async (row: WhoHas, profile: string, on: boolean) => {
    const key = `${row.kind}:${row.name}:${profile}`
    const mark = (v: boolean) => setRows((all) => all?.map((r) => (r.name === row.name && r.kind === row.kind ? { ...r, bots: r.bots.map((b) => (b.profile === profile ? { ...b, on: v } : b)) } : r)) ?? null)
    setBusy(key)
    mark(on)
    try {
      const r = row.kind === 'plugin' ? await hub.rest<{ restart?: boolean }>('/api/connectors/plugin', { profile, name: row.name, action: on ? 'enable' : 'disable' })
        : await hub.rest<{ restart?: boolean }>('/api/connectors/toggle', { profile, kind: 'mcp', name: row.name, enabled: on })
      say(`${row.name} ${on ? 'on' : 'off'} for ${nameOf(profile)}${r.restart ? '. It counts after a restart of the bots\u2019 engine (Settings, This ' + computerWord() + ').' : '. It counts from the next message.'}`)
      onChanged(profile)
    } catch (e) { mark(!on); say((e as Error).message) } finally { setBusy('') }
  }
  if (!rows?.length) return null
  return (
    <section className="page-section conn-team">
      <h2>Who uses what</h2>
      <div className="card card-list">
        {rows.map((c) => {
          const id = `${c.kind}:${c.name}`
          const site = logoSite(c.name, c.site)
          const faces = c.bots.filter((w) => w.on !== false).map((w) => bots.find((b) => b.profile === w.profile)).filter((b) => b !== undefined)
          return (
            <div key={id}>
              <button type="button" className="conn-row conn-team-row" aria-expanded={open === id} onClick={() => setOpen(open === id ? '' : id)}>
                <Logo src={site && !hub.demo ? hub.media(logoPath(site)) : null} name={c.name} />
                <span className="conn-text"><span className="conn-name">{c.name}{c.kind === 'plugin' && <span className="conn-tag">plugin</span>}</span><span className="conn-desc">{whoLine(c, nameOf)}</span></span>
                <span className="conn-faces" aria-hidden>{faces.slice(0, 5).map((b) => <Avatar key={b.profile} bot={b} size={22} />)}</span>
                <ChevronDown size={16} className={open === id ? 'open' : ''} />
              </button>
              {open === id && <div className="conn-team-bots">
                {c.bots.map((w) => {
                  const b = bots.find((x) => x.profile === w.profile)
                  return b && (
                    <div key={w.profile}>
                      <Avatar bot={b} size={26} /><span>{b.name}{!w.signedIn && w.on !== false && <small className="conn-warn">Needs sign-in</small>}</span>
                      <Switch on={w.on !== false} busy={busy === `${id}:${w.profile}`} label={`${c.name} for ${b.name}`} onChange={(v) => !busy && void turn(c, w.profile, v)} />
                    </div>
                  )
                })}
              </div>}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function Logo({ src, name }: { src?: string | null; name: string }) {
  const [broken, setBroken] = useState(false)
  if (!src || broken) return <span className="conn-logo fallback">{name.slice(0, 1).toUpperCase()}</span>
  return <img className="conn-logo" src={src} alt="" loading="lazy" onError={() => setBroken(true)} />
}
/** The logo of a connector or plugin known by its name, else its first letter. */
function NamedLogo({ name }: { name: string }) {
  const site = logoSite(name)
  return <Logo src={site && !hub.demo ? hub.media(logoPath(site)) : null} name={name} />
}

/** Connectors and plugins for one bot: hosted services (shared by all bots), MCP servers and tool groups
 *  (per bot, from its Hermes profile). Everything here can also be done by asking a bot in chat. */
/** The page shell, or the header and scroll area of the Connectors & Plugins card (PC modal, phone sheet). */
function Shell({ card, inSettings, title, sub, tools, children }: { card: boolean; inSettings?: boolean; title: string; sub: string; tools: React.ReactNode; children: React.ReactNode }) {
  if (!card) return <PageShell title={title} sub={sub} tools={tools}>{children}</PageShell>
  return (
    <div className={`conn-card${inSettings ? ' in-settings' : ''}`}>
      <header className="conn-card-head">
        <div className="conn-card-titles"><h1>{title}</h1><p>{sub}</p></div>
        <div className="conn-card-tools">{tools}</div>
      </header>
      <div className="conn-card-body scroll">{children}</div>
    </div>
  )
}

/** `inSettings`: drawn in the PC Settings pane under its own title, so the card leaves its heading out. */
export function ConnectorsPage({ card = false, inSettings = false }: { card?: boolean; inSettings?: boolean }) {
  const active = useGroove((s) => s.active)
  const bots = useGroove((s) => s.bots)
  const say = useGroove((s) => s.say)
  const [profile, setProfile] = useState(active)
  const [data, setData] = useState<ConnectorsData | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<Tab>('connected')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [setup, setSetup] = useState<Setup | null>(null)
  const [authorization, setAuthorization] = useState<(Authorization & { name: string; slug: string }) | null>(null)
  const demo = useGroove((s) => s.conn === 'demo')
  const latestLoad = useRef(0)
  const profileRef = useRef(profile)
  profileRef.current = profile
  const bot = bots.find((b) => b.profile === profile)

  const load = async () => {
    if (profileRef.current !== profile) return
    const id = ++latestLoad.current
    try {
      setError('')
      const result = await hub.rest<ConnectorsData>(`/api/connectors?profile=${encodeURIComponent(profile)}`)
      if (id === latestLoad.current && profileRef.current === profile) setData(result)
    } catch (e) {
      if (id === latestLoad.current && profileRef.current === profile) setError((e as Error).message)
    }
  }
  useEffect(() => {
    setData(null)
    setSetup(null)
    void load()
  }, [profile])

  const run = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy((b) => ({ ...b, [key]: true }))
    try {
      await fn()
      if (done) say(done)
      await load()
    } catch (e) {
      if (profileRef.current === profile) setError((e as Error).message)
    } finally {
      setBusy((b) => ({ ...b, [key]: false }))
    }
  }

  // The switch moves at once; after Hermes saves, the list reloads and must agree, or the reason shows.
  const toggle = (kind: 'mcp' | 'toolset', name: string, enabled: boolean) => {
    const flip = (d: ConnectorsData | null, on: boolean): ConnectorsData | null => d && (kind === 'mcp'
      ? { ...d, connectors: d.connectors.map((c) => (c.name === name ? { ...c, enabled: on } : c)) }
      : { ...d, toolsets: d.toolsets.map((t) => (t.name === name ? { ...t, enabled: on } : t)) })
    setData((d) => flip(d, enabled))
    void run(`${kind}:${name}`, async () => {
      try {
        await hub.rest('/api/connectors/toggle', { profile, kind, name, enabled })
      } catch (e) {
        setData((d) => flip(d, !enabled))
        throw e
      }
      const fresh = await hub.rest<ConnectorsData>(`/api/connectors?profile=${encodeURIComponent(profile)}`)
      const now = kind === 'mcp' ? fresh.connectors.find((c) => c.name === name)?.enabled : fresh.toolsets.find((t) => t.name === name)?.enabled
      if (now !== undefined && now !== enabled) throw new Error(`Hermes did not save ${name} as ${enabled ? 'on' : 'off'}. Try again, or restart the hub if it keeps happening.`)
      say(`${name} ${enabled ? 'on' : 'off'} for ${bot?.name ?? 'this bot'}. It applies from the next message.`)
      if (kind === 'mcp' && enabled) {
        // A server that needs a sign-in can't work yet: open its setup with Sign in ready.
        const check = await hub.rest<{ ok: boolean; oauth_needed?: boolean; oauth_tokens_present?: boolean }>('/api/connectors/mcp/connection', { profile, name, action: 'test' }).catch(() => null)
        if (check && check.oauth_needed && !check.oauth_tokens_present) setSetup({ kind: 'mcp-connection', name, oauth: true })
      }
    })
  }

  const openAuthorization = (url: string) => openExternal(url).catch((e: Error) => setError(e.message))
  const connect = (slug: string, name: string, reconnect = false) =>
    run(`hosted:${slug}`, async () => {
      const res = await hub.rest<Authorization>('/api/connectors/connect', { slug, reconnect })
      setAuthorization({ ...res, slug, name })
      if (res.connectUrl && isTauri()) await openAuthorization(res.connectUrl)
    })

  useEffect(() => {
    if (!authorization?.operation || authorization.settled) return
    let cancelled = false
    const timer = window.setTimeout(async () => {
      try {
        const res = await hub.rest<Authorization>('/api/connectors/connect', { operation: authorization.operation })
        if (cancelled) return
        setAuthorization({ ...authorization, ...res })
        if (res.state === 'connected') void load()
        if (isTauri() && res.connectUrl && !authorization.connectUrl) await openAuthorization(res.connectUrl)
      } catch (e) {
        if (!cancelled) setAuthorization({ ...authorization, settled: true, detail: (e as Error).message })
      }
    }, 2500)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [authorization, profile])

  const install = (name: string) => run(`cat:${name}`, () => hub.rest('/api/connectors/install', { profile, name }), `${name} added to ${bot?.name ?? 'this bot'}`)
  const plugin = (name: string, action: 'enable' | 'disable' | 'add') =>
    run(`plugin:${name}`, async () => {
      const res = await hub.rest<{ restart?: boolean }>('/api/connectors/plugin', { profile, name, action })
      say(`${name} ${action === 'disable' ? 'turned off' : action === 'add' ? 'added' : 'turned on'} for ${bot?.name ?? 'this bot'}${res.restart ? '. Hermes picks it up after its next restart.' : '.'}`)
    })
  const remove = (name: string) => run(`mcp:${name}`, () => hub.rest('/api/connectors/remove', { profile, name }), `${name} removed`)

  const term = q.trim().toLowerCase()
  const match = (...fields: (string | undefined | null)[]) => !term || fields.some((f) => f?.toLowerCase().includes(term))
  const connectedHosted = useMemo(() => (data?.hosted ?? []).filter((h) => h.connected), [data])
  const counts = {
    connected: connectedHosted.length + (data?.connectors.length ?? 0) + (data?.plugins.filter((p) => p.enabled && p.user).length ?? 0),
    plugins: data?.plugins.filter((p) => p.enabled).length ?? 0,
    services: data?.hosted.length ?? 0,
    mcp: data?.catalog.length ?? 0,
    tools: data?.toolsets.filter((t) => t.enabled).length ?? 0,
  }
  const hostedByCat = useMemo(() => {
    const m = new Map<string, ConnectorsData['hosted']>()
    for (const h of data?.hosted ?? []) if (match(h.name, h.description, h.category)) m.set(h.category, [...(m.get(h.category) ?? []), h])
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [data, term])

  return (
    <Shell
      card={card}
      inSettings={inSettings}
      title="Connectors & Plugins"
      sub="Services and tools your bots can use. You can also ask any bot in chat to connect something."
      tools={
        <div className="page-search">
          <Search size={15} />
          <input placeholder="Search connectors" value={q} onChange={(e) => setQ(e.target.value)} />
          {q && (
            <button onClick={() => setQ('')} aria-label="Clear">
              <X size={13} />
            </button>
          )}
        </div>
      }
    >
      <SharedSummary onChanged={(p) => { if (p === profileRef.current) void load() }} />
      <div className="bot-picker">
        {bots.filter((b) => !b.hidden).map((b) => (
          <button key={b.profile} className={`bot-pick${profile === b.profile ? ' on' : ''}`} onClick={() => setProfile(b.profile)}>
            <Avatar bot={b} size={22} />
            <span>{b.name}</span>
          </button>
        ))}
      </div>

      <div className="seg-tabs">
        {(
          [
            ['connected', 'Connected'],
            ['plugins', 'Plugins'],
            ['services', 'Services'],
            ['mcp', 'MCP servers'],
            ['tools', 'Tool groups'],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button key={id} className={`seg-tab${tab === id ? ' on' : ''}`} onClick={() => setTab(id)}>
            {label}
            <span className="seg-count">{counts[id]}</span>
          </button>
        ))}
      </div>

      {error && <div className="error-line">{error}</div>}
      {!data && !error && (
        <div className="loading-block" role="status">
          <Loader2 size={22} className="spin" />
          <div className="loading-title">Loading connectors</div>
          <div className="loading-sub">Asking Hermes what {bot?.name ?? 'this bot'} can use…</div>
        </div>
      )}

      {data && tab === 'connected' && (
        <>
          <section className="page-section">
            <h2>{bot?.name ?? 'This bot'}'s MCP servers</h2>
            {!data.connectors.length && <div className="empty-note">None yet. Add one from the MCP servers tab.</div>}
            <div className="conn-list card hide-empty">
              {data.connectors.filter((c) => match(c.name, c.transport)).map((c) => (
                <div key={c.name} className="conn-row">
                  <NamedLogo name={c.name} />
                  <div className="conn-text">
                    <div className="conn-name">{c.name}</div>
                    <div className="conn-desc">{c.oauth && !c.signedIn ? <span className="conn-warn">Needs sign-in · no tools yet</span> : c.transport}</div>
                  </div>
                  <button className="icon-btn ghost sm" aria-label="Remove" onClick={() => void remove(c.name)}>
                    <Trash2 size={14} />
                  </button>
                  <button className="pill-btn sm" disabled={demo} onClick={() => setSetup({ kind: 'mcp-connection', name: c.name, oauth: c.oauth && !c.signedIn })}>{c.oauth && !c.signedIn ? 'Sign in' : 'Set up'}</button>
                  <Switch on={c.enabled} busy={busy[`mcp:${c.name}`]} label={`${c.name} on`} onChange={(v) => toggle('mcp', c.name, v)} />
                </div>
              ))}
            </div>
          </section>
          <section className="page-section">
            <h2>Plugins on</h2>
            {!data.plugins.some((pl) => pl.enabled && pl.user) && <div className="empty-note">None of your plugins are on for this bot. Turn them on in the Plugins tab.</div>}
            <div className="conn-list card hide-empty">
              {data.plugins.filter((pl) => pl.enabled && pl.user).map((pl) => (
                <div key={pl.name} className="conn-row">
                  <NamedLogo name={pl.name} />
                  <div className="conn-text">
                    <div className="conn-name">{pl.name}</div>
                    <div className="conn-desc">{pl.description}</div>
                  </div>
                  <span className="state on"><Check size={12} /></span>
                </div>
              ))}
            </div>
          </section>
          <section className="page-section">
            <h2>Connected services (all bots)</h2>
            {!connectedHosted.length && <div className="empty-note">No hosted services connected yet. Browse the Services tab to connect one.</div>}
            <div className="conn-list card hide-empty">
              {connectedHosted.filter((h) => match(h.name)).map((h) => (
                <div key={h.slug} className="conn-row">
                  <Logo src={h.logo} name={h.name} />
                  <div className="conn-text">
                    <div className="conn-name">{h.name}</div>
                    <div className="conn-desc">{h.status ?? 'connected'}</div>
                  </div>
                  <span className="state on"><Check size={12} /></span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {data && tab === 'plugins' && (
        <section className="page-section">
          <h2>Plugins for {bot?.name ?? 'this bot'}</h2>
          <p className="page-note">Each bot has its own plugins. Google Workspace provides Gmail tools for bots.</p>
          <button className="pill-btn sm" disabled={demo} onClick={() => setSetup({ kind: 'install' })}><Plus size={14} /> Install plugin</button>
          <div className="conn-list card hide-empty">
            {data.plugins.filter((pl) => match(pl.name, pl.description)).map((pl) => {
              const b = busy[`plugin:${pl.name}`]
              return (
                <div key={pl.name} className="conn-row">
                  <NamedLogo name={pl.name} />
                  <div className="conn-text">
                    <div className="conn-name">
                      {pl.name} {pl.user && <span className="conn-tag">yours</span>}
                    </div>
                    <div className="conn-desc">{pl.description}</div>
                  </div>
                  {pl.missing ? (
                    <button className="pill-btn sm" disabled={b} onClick={() => void plugin(pl.name, 'add')}>
                      {b ? <Loader2 size={13} className="spin" /> : <Plus size={13} />}
                      Add
                    </button>
                  ) : (
                    <>
                      {pl.user && <button className="pill-btn sm" onClick={() => setSetup({ kind: 'plugin', name: pl.name })}>Set up</button>}
                      <Switch on={pl.enabled} busy={b} label={`${pl.name} on`} onChange={(v) => void plugin(pl.name, v ? 'enable' : 'disable')} />
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}

      {data && tab === 'services' && <>
        {data.hostedError && <div className="error-line">{data.hostedError}</div>}
        <p className="page-note">Hermes hosted services are shared across bots. For Gmail, set up Google Workspace under Plugins.</p>
        {authorization && <div className="conn-row card" role="status">
          <div className="conn-text">
            <div className="conn-name">{authorization.name}</div>
            <div className="conn-desc">{authorization.state === 'connected' ? 'Connected' : authorization.detail || (authorization.settled ? 'Sign-in did not complete.' : authorization.connectUrl ? 'Finish signing in in your browser.' : 'Waiting for Hermes to prepare sign-in…')}</div>
          </div>
          {!authorization.settled && authorization.connectUrl && (
            <a href={authorization.connectUrl} target="_blank" rel="noopener noreferrer" className="pill-btn sm"><ExternalLink size={13} /> Open sign-in</a>
          )}
          <button className="icon-btn ghost sm" aria-label="Dismiss sign-in status" onClick={() => setAuthorization(null)}><X size={14} /></button>
        </div>}
        {hostedByCat.map(([cat, list]) => (
          <section key={cat} className="page-section">
            <h2>{cat}</h2>
            <div className="tile-grid">
              {list.map((h) => {
                const b = busy[`hosted:${h.slug}`]
                const broken = h.status === 'failed' || h.status === 'expired' || h.status === 'revoked'
                return (
                  <div key={h.slug} className="tile">
                    <Logo src={h.logo} name={h.name} />
                    <div className="tile-text">
                      <div className="tile-title">{h.name}</div>
                      <div className="tile-desc">{h.description}</div>
                    </div>
                    {h.connected && !broken ? (
                      <span className="state on"><Check size={12} /></span>
                    ) : (
                      <button className="pill-btn sm" disabled={b || (authorization?.slug === h.slug && !authorization.settled)} onClick={() => void connect(h.slug, h.name, broken)}>
                        {b ? <Loader2 size={13} className="spin" /> : <ExternalLink size={13} />}
                        {broken ? 'Reconnect' : 'Connect'}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        ))}
      </>}

      {data && tab === 'mcp' && (
        <section className="page-section">
          <h2>Add to {bot?.name ?? 'this bot'}</h2>
          <button className="pill-btn sm" disabled={demo} onClick={() => setSetup({ kind: 'mcp' })}><Plus size={14} /> Add custom server</button>
          <div className="tile-grid">
            {data.catalog.filter((c) => match(c.name, c.description)).map((c) => {
              const b = busy[`cat:${c.name}`]
              return (
                <div key={c.name} className="tile">
                  <NamedLogo name={c.name} />
                  <div className="tile-text">
                    <div className="tile-title">{c.name}</div>
                    <div className="tile-desc">{c.description}</div>
                  </div>
                  <button className="pill-btn sm" disabled={b} onClick={() => void install(c.name)}>
                    {b ? <Loader2 size={13} className="spin" /> : <Plus size={13} />}
                    Add
                  </button>
                </div>
              )
            })}
          </div>
        </section>
      )}
      {setup && <ConnectorSetup key={`${setup.kind}:${'name' in setup ? setup.name : ''}`} setup={setup} profile={profile} onClose={() => setSetup(null)} onSaved={async (server, oauth) => {
        await load()
        if (server) {
          setTab('connected')
          setSetup({ kind: 'mcp-connection', name: server, oauth })
        }
      }} />}

      {data && tab === 'tools' && (
        <section className="page-section">
          <h2>What {bot?.name ?? 'this bot'} can use</h2>
          <div className="conn-list card hide-empty">
            {data.toolsets.filter((t) => match(t.label, t.name, t.description)).map((t) => (
              <div key={t.name} className="conn-row">
                <span className="conn-logo fallback"><Wrench size={14} /></span>
                <div className="conn-text">
                  <div className="conn-name">{t.label.replace(/^\p{Extended_Pictographic}️?\s*/u, '')}</div>
                  <div className="conn-desc">{t.description}</div>
                </div>
                <Switch on={t.enabled} busy={busy[`toolset:${t.name}`]} label={`${t.name} on`} onChange={(v) => toggle('toolset', t.name, v)} />
              </div>
            ))}
          </div>
        </section>
      )}
    </Shell>
  )
}
