/** Outside AI agents (Claude Code, ChatGPT Codex) that send tasks to the bots through the hub's MCP bridge.
 *  In a bot's chat their task shows like a teammate's message ("1 message with Claude"), so the apps draw them
 *  as a bot-like sender with their own name, colour and shape. Shared by the PC/web app and the iPhone app. */
import type { Bot } from '../types'

const AGENTS: Record<string, { name: string; color: string; shape: Bot['shape'] }> = {
  claude: { name: 'Claude', color: '#D97757', shape: 'spark' },
  codex: { name: 'Codex', color: '#10A37F', shape: 'cloud' },
}

/** A bot-shaped stand-in for an outside agent, or undefined when the handle isn't one. */
export function agentBot(profile: string): Bot | undefined {
  const a = AGENTS[profile]
  if (!a) return undefined
  return {
    profile, name: a.name, role: 'Outside AI agent', section: null, featured: false, hidden: true, color: a.color,
    shape: a.shape, order: 0, avatar: null, description: '', model: { provider: '', model: '' } as Bot['model'],
    models: { mode: 'single' } as Bot['models'], preview: null, lastActive: null,
  }
}

export const isAgent = (profile: string) => profile in AGENTS

/** GET/POST /api/agents/keys: connected agents with their setup commands, and their recent tasks. */
export interface AgentKeys {
  url: string
  agents: { agent: string; name: string; key: string; created?: number; lastUsed?: number; url: string; env: string
    claude: string; codex: string; codexEnv: string; codexTimeout?: string }[]
  tasks: { id: string; agent?: string; bot: string; target: string; state: string; created?: number; done?: boolean }[]
}

/** The roster bot with this handle, or the outside agent that uses it. */
export function findBot(bots: Bot[], profile: string): Bot | undefined {
  return bots.find((b) => b.profile === profile) ?? agentBot(profile)
}
