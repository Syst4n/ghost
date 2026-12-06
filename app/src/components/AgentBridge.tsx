import { useEffect, useState } from 'react'
import { Copy } from 'lucide-react'
import { hub, computerWord } from '../lib/hub'
import { useGroove } from '../lib/store'
import { copyText } from '../lib/nativeActions'
import { agentBot, type AgentKeys } from '../lib/agents'
import { Avatar } from './Avatar'
import { Markdown } from './Markdown'
import { ask } from '../lib/ask'

/** Settings > Bots > Claude and Codex: connect an outside agent to the bots (the hub's MCP bridge), and the bots
 *  setup briefing it reads. Each agent gets its own key; the hub token is never shown here. */
export function AgentBridgeSettings() {
  const [data, setData] = useState<AgentKeys | null>(null)
  const [briefing, setBriefing] = useState('')
  const [showBriefing, setShowBriefing] = useState(false)
  const [busy, setBusy] = useState('')
  const say = useGroove((s) => s.say)
  const load = () => hub.rest<AgentKeys>('/api/agents/keys').then(setData).catch((e: Error) => say(`Couldn't load agents: ${e.message}`))
  useEffect(() => { void load() }, [])
  const change = async (agent: string, remove = false) => {
    if (remove && !await ask(`Disconnect ${agent === 'codex' ? 'Codex' : 'Claude'}? Its key stops working at once.`, { confirm: 'Disconnect', danger: true })) return
    setBusy(agent)
    try {
      setData(await hub.rest<AgentKeys>('/api/agents/keys', { agent, remove }))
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
    <div className="owner-rules">
      <div className="tile-desc">
        Connect Claude Code or ChatGPT Codex to your bots. They read the briefing below, send a task, text or files to the
        bot that owns the job, and get its answer and files back. Bots work on several tasks at the same time. The task shows
        in the bot's chat as a message from Claude or Codex, like a message from a teammate.
      </div>
      {(['claude', 'codex'] as const).map((agent) => {
        const row = keys.find((k) => k.agent === agent)
        const face = agentBot(agent)!
        return (
          <div key={agent} className="tile" style={{ display: 'block' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Avatar bot={face} size={26} />
              <div className="tile-text" style={{ flex: 1 }}>
                <div className="tile-title">{face.name}{agent === 'claude' ? ' Code' : ''}</div>
                <div className="tile-desc">
                  {row ? (row.lastUsed ? `Connected, last used ${new Date(row.lastUsed * 1000).toLocaleString()}` : 'Key ready, not used yet') : 'Not connected'}
                </div>
              </div>
              {row
                ? <button className="pill-btn sm" disabled={busy === agent} onClick={() => void change(agent, true)}>Disconnect</button>
                : <button className="pill-btn sm" disabled={busy === agent || !data} onClick={() => void change(agent)}>Connect</button>}
            </div>
            {row && (
              <div style={{ marginTop: 10 }}>
                <div className="tile-desc">{agent === 'claude'
                  ? 'Run this once in a terminal on the computer where Claude Code runs:'
                  : 'Run these once in a terminal on the computer where Codex runs (the first saves the key, then open a new terminal):'}</div>
                {(agent === 'claude' ? [row.claude] : [row.codexEnv, row.codex]).map((cmd) => (
                  <div key={cmd} style={{ display: 'flex', gap: 6, alignItems: 'flex-start', marginTop: 6 }}>
                    <code style={{ flex: 1, fontSize: 12, wordBreak: 'break-all', padding: '6px 8px', borderRadius: 8, background: 'var(--bubble, rgba(127,127,127,.12))' }}>{cmd}</code>
                    <button className="icon-btn ghost sm" aria-label="Copy command" onClick={() => copy(cmd, 'Command')}><Copy size={14} /></button>
                  </div>
                ))}
                {agent === 'codex' && row.codexTimeout && <div className="tile-desc" style={{ marginTop: 6 }}>
                  So Codex can wait for a bot's answer, add this line under [mcp_servers.ghost-bots] in ~/.codex/config.toml: <code>{row.codexTimeout}</code>
                </div>}
                <small className="tile-desc">Server address: {row.url}. From another computer, use this {computerWord()}'s Tailscale address instead of 127.0.0.1.</small>
              </div>
            )}
          </div>
        )
      })}
      <div className="owner-profile-foot">
        <button className="pill-btn" onClick={() => void openBriefing()}>{showBriefing ? 'Hide briefing' : 'Show bots briefing'}</button>
        {showBriefing && briefing && <button className="pill-btn" onClick={() => copy(briefing, 'Briefing')}>Copy briefing</button>}
      </div>
      {showBriefing && <div className="tile" style={{ display: 'block', maxHeight: 420, overflow: 'auto' }}>{briefing ? <Markdown text={briefing} /> : 'Building…'}</div>}
      {!!data?.tasks?.length && (
        <>
          <div className="tile-desc" style={{ marginTop: 8 }}>Recent tasks from agents</div>
          {data.tasks.slice(0, 8).map((t) => (
            <div key={t.id} className="form-row">
              <span className="label">{agentBot(t.agent ?? '')?.name ?? t.agent} → {t.bot}</span>
              <small className="tile-desc">{t.state}{t.created ? ` · ${new Date(t.created * 1000).toLocaleString()}` : ''}</small>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
