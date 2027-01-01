import { useEffect, useState } from 'react'
import { Copy } from 'lucide-react'
import { hub, computerWord } from '../lib/hub'
import { useGroove } from '../lib/store'
import { keptRead, read } from '../lib/settingsReads'
import { copyText } from '../lib/nativeActions'
import { agentBot, type AgentKeys } from '../lib/agents'
import { Avatar } from './Avatar'
import { Markdown } from './Markdown'
import { ask } from '../lib/ask'

/** Settings > Bots > Claude and Codex: connect an outside agent to the bots (the hub's MCP bridge), and the bots
 *  setup briefing it reads. Each agent gets its own key; the hub token is never shown here. */
export function AgentBridgeSettings() {
  const [data, setData] = useState<AgentKeys | null>(() => keptRead<AgentKeys>('/api/agents/keys') ?? null)
  const [briefing, setBriefing] = useState('')
  const [showBriefing, setShowBriefing] = useState(false)
  const [busy, setBusy] = useState('')
  const [setup, setSetup] = useState<Record<string, boolean>>({})
  const say = useGroove((s) => s.say)
  const load = () => read<AgentKeys>('/api/agents/keys').then(setData).catch((e: Error) => say(`Couldn't load agents: ${e.message}`))
  useEffect(() => { void load() }, [])
  const change = async (agent: string, remove = false) => {
    if (remove && !await ask(`Disconnect ${agent === 'codex' ? 'Codex' : 'Claude'}? Its key stops working at once.`, { confirm: 'Disconnect', danger: true })) return
    setBusy(agent)
    try {
      setData(await hub.rest<AgentKeys>('/api/agents/keys', { agent, remove }))
      setSetup((open) => ({ ...open, [agent]: !remove }))
    } catch (e) {
      say(`Not changed: ${(e as Error).message}`)
    } finally {
      setBusy('')
    }
  }
  const openBriefing = async () => {
    if (showBriefing) return setShowBriefing(false)
    setShowBriefing(true)
    if (!briefing) {
      try {
        setBriefing((await hub.rest<{ briefing: string }>('/api/agents/briefing')).briefing)
      } catch (e) {
        setBriefing(`Couldn't build the briefing: ${(e as Error).message}`)
      }
    }
  }
  const copy = (text: string, what: string) => void copyText(text).then(() => say(`${what} copied`))
  const keys = data?.agents ?? []
  return (
    <div className="agent-bridge">
      <p className="agent-intro">
        Let Claude Code or Codex hand tasks, text and files to the bot that owns the job. The task shows in that bot's chat
        like a message from a teammate, and the answer goes back to Claude or Codex.
      </p>
      <div className="agent-list">
        {(['claude', 'codex'] as const).map((agent) => {
          const row = keys.find((k) => k.agent === agent)
          const face = agentBot(agent)!
          const name = `${face.name}${agent === 'claude' ? ' Code' : ''}`
          // Setup opens by itself for a key nobody has used yet; once it works it folds away.
          const open = setup[agent] ?? Boolean(row && !row.lastUsed)
          const steps = !row ? [] : agent === 'claude'
            ? [{ label: 'In a terminal on the computer where Claude Code runs', cmd: row.claude }]
            : [
                { label: 'Save the key, then open a new terminal', cmd: row.codexEnv },
                { label: 'Add the bots to Codex', cmd: row.codex },
                ...(row.codexTimeout ? [{ label: 'So Codex waits for answers: add under [mcp_servers.ghost-bots] in ~/.codex/config.toml', cmd: row.codexTimeout }] : []),
              ]
          return (
            <div key={agent} className="agent-item">
              <div className="agent-row">
                <Avatar bot={face} size={30} />
                <div className="agent-text">
                  <div className="agent-name">{name}</div>
                  <div className="agent-status">{row ? (row.lastUsed ? `Connected · used ${when(row.lastUsed)}` : 'Connected · not used yet') : 'Not connected'}</div>
                </div>
                {row && (
                  <button className="pill-btn sm" aria-expanded={open} onClick={() => setSetup({ ...setup, [agent]: !open })}>
                    {open ? 'Hide setup' : 'Setup'}
                  </button>
                )}
                {row
                  ? <button className="pill-btn sm" disabled={busy === agent} onClick={() => void change(agent, true)}>Disconnect</button>
                  : <button className="pill-btn sm primary" disabled={busy === agent || !data} onClick={() => void change(agent)}>Connect</button>}
              </div>
              {row && open && (
                <div className="agent-setup">
                  <ol className="agent-steps">
                    {steps.map((step) => (
                      <li key={step.cmd}>
                        <span className="agent-step-label">{step.label}</span>
                        <div className="agent-cmd">
                          {/* The key is cut short on screen; Copy copies the whole command. */}
                          <code>{row.key ? step.cmd.split(row.key).join(`${row.key.slice(0, 8)}…`) : step.cmd}</code>
                          <button className="icon-btn ghost sm" aria-label="Copy" title="Copy" onClick={() => copy(step.cmd, 'Command')}><Copy size={14} /></button>
                        </div>
                      </li>
                    ))}
                  </ol>
                  <p className="agent-note">Server {row.url}. From another computer, use this {computerWord()}'s Tailscale address instead of 127.0.0.1.</p>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="agent-actions">
        <button className="pill-btn sm" onClick={() => void openBriefing()}>{showBriefing ? 'Hide bots briefing' : 'Show bots briefing'}</button>
        {showBriefing && briefing && <button className="pill-btn sm" onClick={() => copy(briefing, 'Briefing')}>Copy briefing</button>}
      </div>
      {showBriefing && <div className="agent-briefing">{briefing ? <Markdown text={briefing} /> : 'Building…'}</div>}
      {!!data?.tasks?.length && (
        <>
          <div className="agent-subhead">Recent tasks</div>
          <div className="agent-tasks">
            {data.tasks.slice(0, 8).map((t) => (
              <div key={t.id} className="agent-task">
                <span className="agent-task-who">{agentBot(t.agent ?? '')?.name ?? t.agent} → {t.bot}</span>
                <span className="agent-task-state">{t.state}{t.created ? ` · ${when(t.created)}` : ''}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** "3:49 PM" today, "yesterday 3:49 PM", else "8 Dec, 3:49 PM". */
function when(seconds: number) {
  const date = new Date(seconds * 1000)
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((day(new Date()) - day(date)) / 86_400_000)
  if (days === 0) return time
  if (days === 1) return `yesterday ${time}`
  return `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`
}
