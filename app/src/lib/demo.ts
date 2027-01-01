/**
 * Built-in demo backend: the same REST paths and gateway methods the hub serves, answered from
 * memory. Used when no hub is reachable (design work, the public web preview, first look on a
 * phone before pairing). Nothing here leaves the page.
 */
import type { HubMessage } from './hub'
import type { Bot, ModelPolicy, Routine } from '../types'
import { demoPlans } from './plans'

const now = () => Date.now() / 1000
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const single = (provider: string, model: string): ModelPolicy => ({ mode: 'single', fast: { provider, model }, deep: { provider, model } })
const auto: ModelPolicy = { mode: 'auto', fast: { provider: 'ollama', model: 'qwen2.5:3b' }, deep: { provider: 'openai-codex', model: 'gpt-5.5' } }

function bot(profile: string, name: string, role: string, section: string | null, color: string, shape: string, extra: Partial<Bot> = {}): Bot {
  return {
    profile, name, role, section, featured: false, hidden: false, color, shape, order: 0, avatar: null,
    description: role, model: { provider: 'openai-codex', model: 'gpt-5.5' }, models: auto, preview: null, lastActive: now(), ...extra,
  }
}

const BOTS: Bot[] = [
  bot('maestro', 'Maestro', 'Coordinator', null, '#E8A33D', 'crown', { featured: true }),
  bot('echo', 'Echo', 'Personal life', 'Studio', '#3B8CF5', 'disc'),
  bot('riff', 'Riff', 'Prompt craft', 'Ops', '#FC4C5C', 'pick'),
  bot('scout', 'Scout', 'Shopping', 'Ops', '#9AA3AD', 'hood', { models: single('ollama', 'qwen-hauhau-9b') }),
  bot('relay', 'Relay', 'Phone actions', 'Ops', '#6C5CE0', 'shield'),
  bot('lumen', 'Lumen', 'Lights', 'Ops', '#F4F1EA', 'spark', { models: single('ollama', 'qwen2.5:3b') }),
  bot('atlas', 'Atlas', 'Work', 'Work', '#C98F52', 'gem'),
  bot('sage', 'Sage', 'Tutor', 'Work', '#905AFB', 'cloud'),
]

type Row = Record<string, any>
const u = (text: string, ago: number): Row => ({ role: 'user', text, timestamp: now() - ago })
const a = (text: string, ago: number, extra: Row = {}): Row => ({ role: 'assistant', text, timestamp: now() - ago, ...extra })

/** Where the turn holding row `at` starts (the owner's message), as the hub cuts pages. */
function turnStart(rows: Row[], at: number): number {
  for (let i = Math.min(at, rows.length - 1); i >= 0; i--) if ((rows[i] as any).role === 'user' && !(rows[i] as any).display_kind) return i
  return 0
}

const HISTORY: Record<string, Row[]> = {
  maestro: [
    u('Morning. What is on today?', 9000),
    a('Three things on the board:\n\n1. **Atlas** has the project summary ready.\n2. **Scout** found the air purifier at a lower price.\n3. **Lumen** will warm the desk lights at sunset.\n\nWant me to pull any of them up?', 8990),
    u('Ask @scout for the purifier link', 8000),
    a('', 7995, { tool_calls: [{ id: 'c1', function: { name: 'message_agent', arguments: '{"target":"scout","message":"Send the purifier link and price."}' } }] }),
    { role: 'tool', tool_call_id: 'c1', content: '{"to":"scout","reply":"Example Air Filter, 129 USD, in stock. https://example.com/air-filter","status":"settled"}', timestamp: now() - 7990 },
    a('@scout has it: Example Air Filter at 129 USD, in stock. I can have Scout order it when you say go.\n\nhttps://example.com/air-filter', 7985),
    u('Send me the project summary from @atlas', 7000),
    a('', 6995, { tool_calls: [{ id: 'c2', function: { name: 'message_agent', arguments: '{"target":"atlas","message":"Send the project summary file."}' } }] }),
    { role: 'tool', tool_call_id: 'c2', content: '{"to":"atlas","reply":"Saved it: C:\\\\Users\\\\you\\\\Documents\\\\Groove\\\\Project summary.pdf","status":"settled"}', timestamp: now() - 6990 },
    a('Here is the project summary from @atlas:\n\nC:\\Users\\you\\Documents\\Groove\\Project summary.pdf', 6985),
  ],
  sage: [
    u('Why would I learn prompting if I can tell an AI to write the prompt?', 4000),
    a('You can tell an AI to write the prompt. For production work, that is already Riff\'s job, not yours.\n\nWhat you can\'t hand off is knowing whether the prompt, or the output, is what you meant. If "cinematic" and "professional" still feel like clear direction to you, they will also feel clear when an AI writes them into a longer prompt. You get a polished guess, not your taste.\n\nThe rewrite is still waiting when you want it: `Make this photo cinematic`: night, desk, record playing, lamp on.', 3990),
  ],
  echo: [u('What is tomorrow like?', 20000), a('Tomorrow is a 09:00 to 12:00 workshop, then free. Gym is booked for 16:00.', 19990)],
  riff: [a('Here is how this setup works, in short: tell me the job, I write the prompt, you approve it.', 50000)],
  scout: [
    { role: 'user', display_kind: 'internal_notification', text: 'Message from Maestro (@maestro): Send the purifier link and price.', timestamp: now() - 7994 },
    a('', 7993, { tool_calls: [{ id: 's1', function: { name: 'web_search', arguments: '{"query":"Example Air Filter price UAE"}' } }] }),
    { role: 'tool', tool_call_id: 's1', content: 'Example Air Filter - 129 USD - in stock (3 shops)', timestamp: now() - 7992 },
    a('Example Air Filter, 129 USD, in stock. https://example.com/air-filter', 7991),
    a('Mission complete. The Levoit order is placed and arrives Thursday.', 30000),
  ],
  relay: [a('Draft SMS is ready on your phone. Say send when you want it out.', 60000)],
  lumen: [a('Both lights confirmed warm white at 40%.', 26000), a('Sunset is at 17:41 today. How should the desk lights change?\n\n```choices\nWarm white at 40%\nCandle light at 20%\nLeave them as they are\n```', 25000)],
  atlas: [
    a('Yes. Silver tier members get lounge access on that fare.', 70000),
    { role: 'user', display_kind: 'internal_notification', text: 'Message from Maestro (@maestro): Send the project summary file.', timestamp: now() - 6994 },
    a('', 6993, { tool_calls: [{ id: 'f1', function: { name: 'read_file', arguments: '{"path":"C:\\\\Users\\\\you\\\\Documents\\\\Groove\\\\Project summary.pdf"}' } }] }),
    { role: 'tool', tool_call_id: 'f1', content: 'Project summary.pdf (2 pages)', timestamp: now() - 6992 },
    a('Saved it: C:\\Users\\you\\Documents\\Groove\\Project summary.pdf', 6991),
  ],
}

/** A local time `hours` from now as the hub writes a routine's next run ("2026-12-20T21:00:00"), so Beacon's page
 *  has a routine coming up in the demo. */
const inHours = (hours: number) => {
  const d = new Date(Date.now() + hours * 3600_000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00`
}

const ROUTINES: Record<string, Routine[]> = {
  maestro: [
    { id: 'r1', name: 'Morning brief', schedule: '0 7 * * *', enabled: true, next: inHours(14), prompt: 'Check my calendar and to-dos, then give me a short brief for today with my top 3.',
      problem: { at: inHours(-2), text: 'The computer was asleep or off.', missed: true } },
    { id: 'r2', name: 'Weekly review', schedule: '0 18 * * 0', enabled: false, next: null, prompt: 'Look back at my week and list what is still open.' },
  ],
  lumen: [{ id: 'r3', name: 'Evening warm lights', schedule: '30 18 * * *', enabled: true, next: inHours(1.5), lastRun: inHours(-22), prompt: 'Set the desk lights to warm white at 40%.' }],
}
const DEMO_MODELS = [{ provider: 'openai-codex', model: 'gpt-6-luna' }, { provider: 'openai-codex', model: 'gpt-6-sol' }]
const demoOffset = () => -new Date().getTimezoneOffset()
const demoRoutines = (profile: string) => (ROUTINES[profile] ?? []).map((r) => ({ ...r, offset: demoOffset(), profile }))

const DEMO_FILES: Record<string, { id: string; name: string; mime: string; size: number; ts: number; url: string; source: string }[]> = {
  maestro: [{ id: 'f1', name: 'Q3 plan.pdf', mime: 'application/pdf', size: 482000, ts: Date.now() / 1000 - 86400, url: '', source: 'sent' },
    { id: 't1', name: 'bag-weights.page.tsx', mime: 'text/plain', size: 760, ts: now() - 300, url: '', source: 'tool' },
    { id: 'p1', name: 'q3-budget.page.tsx', mime: 'text/plain', size: 4200, ts: Date.now() / 1000 - 2 * 3600, url: '', source: 'made' }],
  lumen: [{ id: 'f2', name: 'living-room.jpg', mime: 'image/jpeg', size: 1210000, ts: Date.now() / 1000 - 3 * 86400, url: '', source: 'sent' }],
}

/** Hosted apps for the demo's Connect apps screen (account-wide in Hermes). */
const DEMO_APPS = [
  { slug: 'gmail', name: 'Gmail', description: 'Read, search and draft email.', category: 'Productivity', logo: null, connected: true, status: 'connected', enabled: true },
  { slug: 'google-calendar', name: 'Google Calendar', description: 'Search events and schedule meetings.', category: 'Productivity', logo: null, connected: true, status: 'connected', enabled: true },
  { slug: 'notion', name: 'Notion', description: 'Search and update pages and databases.', category: 'Productivity', logo: null, connected: true, status: 'connected', enabled: true },
  { slug: 'google-drive', name: 'Google Drive', description: 'Search, read and share files.', category: 'Files', logo: null, connected: false, status: null, enabled: true },
  { slug: 'slack', name: 'Slack', description: 'Read channels and send messages.', category: 'Communication', logo: null, connected: false, status: null, enabled: true },
  { slug: 'github', name: 'GitHub', description: 'Issues, pull requests and code search.', category: 'Developer', logo: null, connected: false, status: null, enabled: true },
  { slug: 'spotify', name: 'Spotify', description: 'Play music and build playlists.', category: 'Media', logo: null, connected: false, status: null, enabled: true },
]

const REPLIES = [
  'Done. I kept it short so you can scan it:\n\n- The first pass is finished and checked.\n- Nothing needed your sign-off.\n- I saved the detail to memory so the next step starts from here.',
  'Fair point. Here is the plain version.\n\n**What changes:** only the part you named.\n\n**What stays:** everything else, including the tone you approved yesterday.\n\nSay the word and I will apply it.',
  'Here is a quick table:\n\n| Option | Cost | Speed |\n| --- | --- | --- |\n| Local 9B | free | fast for short answers |\n| Codex | subscription | best for hard problems |\n\nI would use the local model for quick questions and Codex when reasoning matters.',
  'On it. A small example:\n\n```python\ndef tempo(bpm: int) -> float:\n    """Seconds per beat."""\n    return 60 / bpm\n```\n\nThat is the whole idea. Want the full script?',
]

/** What the bot maker writes in the demo (KHA-156). */
const DEMO_CARD = {
  name: 'Car Costs', role: 'Car costs', group: '',
  owns: ['Everything the car costs: fuel, repairs, insurance, parking', 'Mileage, and when the next service is due'],
  never: ['Pay a bill (that is the Buyer)'], hands_to: {},
  examples: ['I paid 60 euros for fuel', 'new tyres, 400 euros', 'how much did the car cost me this month', 'when is the next oil change', 'the garage charged 220 for brakes'],
  persona: 'You keep the car costs. You write down each cost with its date and kind, and you add them up when asked.',
  schedule: [{ id: 'month', title: 'Monthly car costs', cron: '0 9 1 * *', what: 'Add up last month and show it here.' }],
}

export class DemoBackend {
  private skillsOff = new Set<string>()
  /** Changes one demo routine, as the hub does. */
  private routine(what: string, body: any) {
    const rows = (ROUTINES[body.profile] ??= [])
    const at = rows.findIndex((r) => r.id === body.id)
    const row = rows[at]
    if (what === 'toggle' && row) row.enabled = body.enabled
    if (what === 'delete' && row) rows.splice(at, 1)
    if (what === 'dismiss' && row) row.problem = null
    if (what === 'run' && row) {
      row.running = true
      setTimeout(() => Object.assign(row, { running: false, problem: null, lastRun: inHours(0) }), 6000)
    }
    if (what === 'save') {
      const next = { ...(row ?? { id: `r${Date.now()}`, enabled: true, next: null }), name: body.name || 'Routine', schedule: body.when, prompt: body.prompt, model: body.model } as Routine
      if (row) rows.splice(at, 1)
      if (body.to) (ROUTINES[body.to] ??= []).push(next)
      else rows.splice(row ? at : rows.length, 0, next)
    }
    return { routines: demoRoutines(body.profile) }
  }

  private reactions: Record<string, Record<string, { emoji: string; actor: string }[]>> = {}
  private bots = BOTS.map((b) => ({ ...b }))
  private sections = ['Studio', 'Ops', 'Work']
  /** Settings > General > Opens first ('' = automatic). */
  private homeBot = ''
  private turn = 0
  private running: Record<string, boolean> = {}
  private resetProfiles = new Set<string>()
  private approvals = 'smart'
  private perms: Record<string, { actions: string; guard: boolean; computer: string; grants: { covers: string; scope: string; at: number; by: string }[] }> = {}
  /** A bot's permissions as /api/abilities answers them. */
  private permission(profile: string, body?: any) {
    const i = this.bots.findIndex((b) => b.profile === profile)
    const p = this.perms[profile] ??= { actions: i === 2 ? 'allow' : 'ask', guard: true, computer: i === 1 ? 'off' : 'smart',
      grants: i === 1 ? [{ covers: 'sending and confirming on example.com in the bots\' browser', scope: 'always', at: 1, by: 'the card' }] : [] }
    if (body?.approvals) p.computer = body.approvals
    if (typeof body?.guard === 'boolean') p.guard = body.guard
    if (body?.settings?.actions) p.actions = body.settings.actions
    if (typeof body?.dropGrant === 'string') p.grants = p.grants.filter((g) => g.covers !== body.dropGrant)
    return { profile, settings: { actions: p.actions, editBots: 'ask', planning: 'auto' }, browser: { mode: 'own', ours: true },
      guard: { installed: p.guard }, computer: p.computer, approvals: { mode: p.computer }, grants: p.grants }
  }
  /** Demo bot cards: an Add to your Vault card in the first bot's chat, so the preview shows it. */
  private signins: any[] = [{ id: 'demo-ask', kind: 'vault-add', want: 'login', profile: 'maestro', slug: '', url: '', site: 'https://www.netflix.com',
    reason: 'To check what is new on your watch list', at: Date.now() - 60_000 }]
  private plans: { gemini: '' | 'waiting' | 'done' } = { gemini: '' }
  private vault: any[] = [
    { key: 'login|amazon|https://www.amazon.co.uk', kind: 'login', label: 'Amazon', origin: 'https://www.amazon.co.uk', username: 'you@example.com', hint: 'Personal shopping', bots: [] as string[] },
    { key: 'login|github.com|https://github.com', kind: 'login', label: 'github.com', origin: 'https://github.com', username: 'you', two_step: true, hint: '', bots: [] as string[] },
    { key: 'card|everyday card •••• 4242|', kind: 'card', label: 'Everyday card •••• 4242', origin: '', brand: 'Visa', last4: '4242', exp_month: '07', exp_year: '2029',
      cardholder_name: 'Alex Morgan', bank: 'example.com', color: 'navy', hint: 'Use for work purchases', bots: ['maestro'],
      sites: [{ origin: 'https://checkout.stripe.com', key: 'card|everyday card •••• 4242|https://checkout.stripe.com', bots: ['maestro'] }] },
    { key: 'card|travel •••• 4444|', kind: 'card', label: 'Travel •••• 4444', origin: '', brand: 'Mastercard', last4: '4444', exp_month: '11', exp_year: '2028',
      cardholder_name: 'Alex Morgan', color: 'graphite', hint: '', bots: [] as string[], sites: [] },
    { key: 'contact|home|', kind: 'contact', label: 'Home', origin: '', city: 'Springfield', country: 'Example', hint: '', bots: [] as string[] },
  ]

  /** Demo Ghost Bot updates: version 0.3.6 waits; Download, Install and Send to iPhone walk through their steps. */
  /** Workflows page demo (no hub): three workflows, one of them with a run going, so the page shows a live board. */
  private wf: { workflows: any[]; runs: Record<string, any[]>; live: Record<string, any> } = (() => {
    const now = Date.now() / 1000
    const node = (id: string, kind: string, x: number, y: number, fields: Record<string, string>) => ({ id, kind, x, y, fields })
    const news = {
      id: 'wf-news', name: 'Morning news brief', active: true, lead: 'atlas', updated: now - 3600,
      nodes: [node('t', 'trigger', 0, 60, { trigger: 'schedule', every: 'day', time: '08:00', day: 'mon' }),
        node('a', 'agent', 350, 0, { bot: 'scout', task: 'Find the 5 biggest tech stories of the night. {{input}}' }),
        node('l', 'llm', 700, 60, { prompt: 'Summarize this in 5 lines.' }),
        node('o', 'output', 1050, 60, { target: 'notify' })],
      edges: [{ id: 'e1', from: 't', to: 'a' }, { id: 'e2', from: 'a', to: 'l' }, { id: 'e3', from: 'l', to: 'o' }],
    }
    const poster = {
      id: 'wf-poster', name: 'Poster from a prompt', active: false, lead: 'maestro', updated: now - 86400,
      nodes: [node('t', 'trigger', 0, 40, { trigger: 'manual' }), node('p', 'prompt', 340, 0, { text: 'A neon city at night, rain' }),
        node('i', 'image', 690, 20, { provider: '', model: '', prompt: '{{input}}', aspect: '1:1' }),
        node('q', 'approval', 1040, 40, { question: 'Keep this one?' })],
      edges: [{ id: 'e1', from: 't', to: 'p' }, { id: 'e2', from: 'p', to: 'i' }, { id: 'e3', from: 'i', to: 'q' }],
    }
    const prices = {
      id: 'wf-prices', name: 'Watch a price', active: false, lead: 'sage', updated: now - 7 * 86400,
      nodes: [node('t', 'trigger', 0, 0, { trigger: 'manual' }), node('c', 'condition', 340, 0, { rule: 'Is the price below 100?' })],
      edges: [{ id: 'e1', from: 't', to: 'c' }],
    }
    const live = { id: 'run-1', workflow: 'wf-news', name: news.name, reason: 'manual', state: 'running', started: now - 40, lead: 'atlas',
      steps: { t: { state: 'done', output: 'Started by hand' }, a: { state: 'running', bot: 'scout', started: now - 30 } } }
    const old = { id: 'run-0', workflow: 'wf-poster', name: poster.name, reason: 'manual', state: 'done', started: now - 90000, finished: now - 89900,
      steps: { t: { state: 'done' }, p: { state: 'done', output: 'A neon city at night, rain' }, i: { state: 'done' }, q: { state: 'done' } } }
    return { workflows: [news, poster, prices], runs: { 'wf-poster': [old] }, live: { 'wf-news': live } }
  })()

  private code = { phase: 'available', at: 0 }
  private phoneSent = { state: 'idle', at: 0 }

  private codeUpdate(path: string, body?: any) {
    const now = Date.now() / 1000
    const c = this.code
    if (path.endsWith('/download') && c.phase === 'available') Object.assign(c, { phase: 'downloading', at: now })
    if (path.endsWith('/apply') && (c.phase === 'downloaded' || body?.rebuild)) Object.assign(c, { phase: 'updating', at: now })
    const steps = ['Getting the new code', 'Checking the new hub code', 'Building the web app', 'Restarting the hub']
    if (c.phase === 'downloading' && now - c.at > 1.5) c.phase = 'downloaded'
    const step = Math.floor((now - c.at) / 1.6)
    if (c.phase === 'updating' && step >= steps.length) Object.assign(c, { phase: 'done', at: now })
    const done = c.phase === 'done'
    const changes = ['Ghost Bot updates in three steps: Download, Install and rebuild, Send to iPhone', 'Pick the bot that opens first', 'Chat scroll stays put while older messages load']
    const status = c.phase === 'downloading' ? { state: 'downloading', message: 'Checking that version 0.3.6 installs cleanly' }
      : c.phase === 'downloaded' ? { state: 'downloaded', message: 'Version 0.3.6 is downloaded and ready to install.' }
      : c.phase === 'updating' ? { state: step >= 3 ? 'restarting' : 'updating', message: steps[Math.min(step, 3)], done: steps.slice(0, Math.min(step, 3)), started: c.at }
      : done ? { state: 'done', message: 'Updated.' } : { state: 'idle' }
    return {
      ok: true, available: !done, behind: done ? 0 : 3, ahead: 0, current: done ? 'a1b2c3d' : '8864c64', target: 'a1b2c3d',
      version: done ? '0.3.6' : '0.3.5', targetVersion: '0.3.6', running: done ? '0.3.6' : '0.3.5', restartNeeded: false,
      downloaded: ['downloaded', 'updating'].includes(c.phase) ? { target: 'a1b2c3d', version: '0.3.6', at: c.at, changes, problem: null } : null,
      changes: done ? [] : changes, localEdits: [], desktop: true, iphoneRebuild: false, checkedAt: now - 300, platform: 'win32', retry: false,
      status, last: done ? { at: c.at, from: '8864c64', to: 'a1b2c3d', version: '0.3.6', changes, notes: [], relaunch: true, desktop: true } : null,
      window: { stale: done, ready: done, version: '0.3.5', built: done ? { commit: 'a1b2c3d', version: '0.3.6', at: c.at } : null, exe: true },
    }
  }

  private phoneUpdate(path: string) {
    const now = Date.now() / 1000
    const p = this.phoneSent
    if (path.endsWith('/send') && p.state === 'idle') Object.assign(p, { state: 'sending', at: now })
    if (p.state === 'sending' && now - p.at > 2) Object.assign(p, { state: 'sent', at: now })
    const running = { id: 'demo-1', commit: '8864c64', version: '0.3.5', createdAt: new Date(Date.now() - 86_400_000).toISOString() }
    const latest = { id: 'demo-2', commit: 'a1b2c3d', version: '0.3.6', createdAt: new Date().toISOString() }
    return {
      runtimeVersion: '0.1.4', version: '0.3.6', approval: true, upToDate: true, latest,
      released: p.state === 'sent' ? latest : running, sent: p.state === 'sent' ? { at: p.at, by: 'pc' } : { at: now - 86_400, by: 'phone' },
      phone: { at: now - 600, id: running.id, version: running.version, commit: running.commit, known: true },
      status: p.state === 'sending' ? { state: 'sending', message: 'Getting the iPhone update ready' }
        : p.state === 'sent' ? { state: 'sent', message: 'Sent 0.3.6 to your iPhone. Open Ghost Bot there and tap Update.' } : { state: 'idle' },
    }
  }

  private emit: (msg: HubMessage) => void

  constructor(emit: (msg: HubMessage) => void) {
    this.emit = emit
    for (const b of this.bots) {
      const rows = HISTORY[b.profile] ?? []
      const last = [...rows].reverse().find((r) => r.text)
      b.preview = last?.text?.replace(/[*_`#|]/g, '').replace(/\s+/g, ' ').slice(0, 90) ?? null
      if (last?.timestamp) b.lastActive = last.timestamp
    }
  }

  async rest(path: string, body?: any): Promise<any> {
    const url = new URL(path, 'http://demo')
    const q = url.searchParams
    switch (url.pathname) {
      case '/api/roster':
        return { sections: [...this.sections], bots: this.bots.map((item) => ({ ...item, ...(item.profile === this.homeBot ? { home: true } : {}) })), user: { name: 'You' } }
      case '/api/home-bot':
        this.homeBot = String(body?.profile ?? '')
        this.emit({ type: 'roster' })
        return { ok: true, profile: this.homeBot }
      case '/api/health':
        return {
          hub: 'demo', hostname: 'This device', os: 'Demo',
          hermes: { version: 'Demo data (no hub connected)', home: '', links: [] },
          servers: { ollama: { up: true, models: ['qwen2.5:3b', 'qwen-hauhau-9b'], loaded: [] } },
          gpu: { name: 'Demo GPU', vramTotalMiB: 8188, vramUsedMiB: 2100, utilization: 3, temperatureC: 48 },
        }
      case '/api/approval-rules':
        return { rules: q.get('kind') === 'allow' ? [] : ['send email', 'git push'], max: 20 }
      case '/api/agents/keys': {
        // Claude connected with a made-up key, Codex not, so the Settings page shows both states.
        const url = 'http://127.0.0.1:7430/mcp', key = 'gba_demo0000000000000000000000000000', env = 'GHOST_CLAUDE_KEY'
        return { url, tasks: [{ id: 'demo-task', agent: 'claude', bot: 'Atlas', target: 'atlas', state: 'done', created: Date.now() / 1000 - 3600 }],
          agents: [{ agent: 'claude', name: 'Claude', key, url, env, lastUsed: Date.now() / 1000 - 3600,
            claude: `claude mcp add --scope user --transport http ghost-bots ${url} --header "Authorization: Bearer ${key}"`,
            codex: `codex mcp add ghost-bots --url ${url} --bearer-token-env-var ${env}`, codexEnv: `setx ${env} "${key}"` }] }
      }
      case '/api/agents/briefing':
        return { briefing: '# Bots setup briefing\n\nDemo data: connect to your PC to see your own team.\n', file: '' }
      case '/api/signins':
        return { signins: this.signins }
      case '/api/vault/ask': {
        const card = this.signins.find((c) => c.id === body?.id)
        if (!card) return { error: 'That card has expired.' }
        if (card.done) return { error: 'That card was already answered.' }
        if (!body?.skip) {
          const v = body.values ?? {}
          const digits = String(v.card_number ?? '').replace(/\D/g, '')
          const label = card.want === 'card' ? `Card •••• ${digits.slice(-4)}` : String(card.site ?? '').replace('https://', '')
          this.vault.push(card.want === 'card'
            ? { key: `card|${label}|${Date.now()}`, kind: 'card', label, origin: '', brand: digits.startsWith('5') ? 'Mastercard' : 'Visa', last4: digits.slice(-4), cardholder_name: v.cardholder_name, hint: '', bots: [], sites: [] }
            : { key: `login|${label}|${Date.now()}`, kind: 'login', label, origin: card.site, username: v.username, hint: '', bots: [] })
          Object.assign(card, { done: 'done', label, saved: true })
          return { ok: true, done: 'done', label, saved: [card.profile] }
        }
        card.done = 'skipped'
        return { ok: true, done: 'skipped' }
      }
      case '/api/router':
        return { enabled: false, model: '' }
      case '/api/takeover/status':
        return { open: false, held: false }
      case '/api/knowledge':
        return {
          folder: 'C:\\Users\\you\\AppData\\Local\\hermes\\knowledge',
          pages: [
            { name: 'index.md', title: 'What the bots know (index)', lines: 3, updated: Date.now() / 1000 - 600, path: 'C:\\knowledge\\index.md' },
            ...[['work.md', 'Work', 6], ['projects.md', 'Projects', 7], ['home.md', 'Home', 6], ['shopping.md', 'Shopping', 7], ['preferences.md', 'Preferences', 12], ['bot-team.md', 'Bot team', 20],
              ['bot-ghost.md', 'What Ghost has learned', 12], ['bot-scout.md', 'What Scout has learned', 3], ['family.md', 'Family', 0]].map(([name, title, lines], i) => ({
              name: String(name), title: String(title), lines: Number(lines), updated: Date.now() / 1000 - 90000 * (i + 1), path: `C:\\knowledge\\${name}` })),
            { name: 'travel.md', title: 'Travel', lines: 4, updated: Date.now() / 1000 - 3600, path: 'C:\\knowledge\\travel.md' },
          ],
        }
      case '/api/knowledge/page':
        return { ok: true, name: 'travel.md', text: '# Travel\n- 2026-12-27: The passport expires on 7 March 2028. (from: Sam in chat)\n' }
      case '/api/memory':
        return {
          enabled: body?.enabled ?? true, model: body?.model || 'bot', chosen: body?.model ?? '', models: ['qwen2.5:3b'], suggested: 'bot',
          lastRun: Date.now() / 1000 - 600, folder: 'C:\\Users\\you\\AppData\\Local\\hermes\\knowledge',
          recent: [{ at: Date.now() / 1000 - 600, bot: 'Ghost', line: 'shopping.md: - 2026-11-17: Desk lamp ordered, arrives 19 Nov [until 2026-11-26] (from: chat with Ghost, memory keeper)' }],
          ran: body?.run ? { bot: 'Ghost', saved: [] } : null,
        }
      case '/api/vault':
      case '/api/vault/item':
      case '/api/vault/item/delete': {
        const all = this.bots.map((b) => b.profile)
        for (const v of this.vault) if (!v.bots.length) v.bots = [...all]
        if (url.pathname === '/api/vault' && body) {
          const s = body.secret ?? {}
          const digits = String(s.card_number ?? '').replace(/\D/g, '')
          const [m, y] = String(s.expiry ?? '').split('/')
          const origin = body.origin ? `https://${String(body.origin).replace(/^https?:\/\//, '').split('/')[0]}` : ''
          this.vault.push({ key: `${body.kind}|${body.label}|${origin}|${Date.now()}`, kind: body.kind, label: body.label || (digits ? `Visa •••• ${digits.slice(-4)}` : origin.replace('https://', '') || 'Home'),
            origin, username: s.username, last4: digits.slice(-4) || undefined, brand: digits ? 'Visa' : undefined, exp_month: m, exp_year: y, city: s.city, country: s.country,
            hint: body.hint ?? '', bots: body.bots?.length ? body.bots : all })
        }
        if (url.pathname === '/api/vault/item') this.vault = this.vault.map((v) => v.key === body.key ? { ...v, ...('hint' in body ? { hint: body.hint } : {}), ...('bank' in body ? { bank: body.bank } : {}), ...('color' in body ? { color: body.color } : {}) } : v)
        if (url.pathname === '/api/vault/item/delete') this.vault = this.vault.filter((v) => v.key !== body.key).map((v) => ({ ...v, sites: v.sites?.filter((x: { key: string }) => x.key !== body.key) }))
        return { ok: true, items: this.vault.map((v) => ({ ...v })), bots: all, unreachable: [] }
      }
      case '/api/owner-facts':
        return { facts: body?.facts ?? ['Their name is Sam.', 'They work from home.', 'They live in Leeds. Their time zone is Europe/London.', 'They live in Leeds, in the time zone Europe/London.'], max: 40 }
      case '/api/owner-profile':
        return { text: String(body?.text ?? '# Sam\'s profile\n\n## About me\n- Call me Sam.\n- I am left-handed.\n\n## How to talk to me\n- Lead with the answer.\n\n## Projects\n- A small music player for Windows.'), max: 40000 }
      case '/api/owner-rules':
        return { rules: body?.rules ?? ['Use this computer\'s local time for dates, times and reminders.', 'Write in simple, plain English.'] }
      case '/api/code-update':
      case '/api/code-update/download':
      case '/api/code-update/apply':
      case '/api/code-update/restart':
        return this.codeUpdate(url.pathname, body)
      case '/api/phone-update':
      case '/api/phone-update/publish':
      case '/api/phone-update/send':
        return this.phoneUpdate(url.pathname)
      case '/api/subscriptions':
        return demoPlans(this.plans)
      case '/api/subscriptions/signin':
      case '/api/subscriptions/answer':
      case '/api/subscriptions/cancel':
      case '/api/subscriptions/signout':
        if (body?.provider === 'google-ai-ultra') {
          this.plans.gemini = url.pathname.endsWith('signin') ? 'waiting' : url.pathname.endsWith('answer') ? 'done' : ''
        }
        return demoPlans(this.plans)
      case '/api/local-models':
        return { hold: '30m', loaded: [{ name: 'qwen-hauhau-9b', sizeVram: 6.1 * 1024 ** 3, size: 6.4 * 1024 ** 3, expiresAt: new Date(Date.now() + 22 * 60000).toISOString(), busy: [] }] }
      case '/api/local-models/unload':
        return { ok: true, unloaded: ['qwen-hauhau-9b'], busy: [] }
      case '/api/models':
        return {
          providers: [
            { slug: 'ollama', name: 'Ollama (this PC)', authenticated: true, kind: 'local', models: ['qwen2.5:3b', 'qwen-hauhau-9b', 'gemma4:12b'], extraHigh: [] },
            { slug: 'openai-codex', name: 'ChatGPT (Codex subscription)', authenticated: true, kind: 'cloud', models: ['gpt-5.5', 'gpt-5.5-codex', 'gpt-5.5-mini'], extraHigh: ['gpt-5.5', 'gpt-5.5-codex'] },
            { slug: 'openrouter', name: 'OpenRouter', authenticated: false, kind: 'cloud', models: [] },
          ],
        }
      case '/api/usage': {
        // A made-up plan so previews show the plan meter (Session and Weekly windows).
        const now = Date.now() / 1000
        const subscription = {
          available: true, provider: 'openai-codex', plan: 'Plus', title: 'ChatGPT Plus', fetchedAt: now,
          windows: [
            { label: 'Session', usedPercent: 38, botTokens: { maestro: 210000, echo: 90000, atlas: 60000 }, otherTokens: 160000, resetAt: now + 2.4 * 3600, detail: null, scope: 'session' },
            { label: 'Weekly', usedPercent: 81, botTokens: { maestro: 1900000, echo: 700000, atlas: 400000, scout: 90000 }, otherTokens: 2300000, resetAt: now + 3.2 * 86400, detail: null, scope: 'weekly' },
          ],
        }
        // One set of made-up days, so the meter, every range and the key agree as they do with a real hub.
        const dayCost = (i: number) => Math.round((0.05 + Math.abs(Math.sin(i * 1.7)) * 0.4) * 100) / 100
        const range = (days: number) => {
          const midnight = new Date()
          midnight.setHours(0, 0, 0, 0)
          const since = midnight.getTime() / 1000 - (days - 1) * 86400
          const daily = Array.from({ length: days }, (_, i) => {
            const d = new Date((since + i * 86400 + 43200) * 1000)
            const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
            const cost = dayCost(90 - days + i)
            return { date, cost, tokens: Math.round(cost * 400000) }
          })
          return { since, daily, cost: Math.round(daily.reduce((n, d) => n + d.cost, 0) * 100) / 100 }
        }
        const days = q.get('summary') === 'subscription' ? 7 : Number(q.get('days') ?? 30)  // the meter: 7 days
        const { since, daily, cost } = range(days)
        const allTokens = daily.reduce((n, d) => n + d.tokens, 0)
        // Every split comes from the same days, so models, bots and the headline add up for any range (KHA-61).
        const part = (share: number) => Math.round(cost * share * 100) / 100
        const toks = (share: number) => Math.round(allTokens * share)
        const io = (share: number) => ({ input: Math.round(toks(share) * 0.88), output: toks(share) - Math.round(toks(share) * 0.88) })
        const chats = Math.max(1, Math.round(days * 1.5))
        const models = [
          { model: 'moonshotai/kimi-k3', name: 'Kimi K3', provider: 'openrouter', cost: part(0.6), ...io(0.4), sessions: Math.round(chats * 0.4), bots: ['Maestro', 'Atlas'], estimated: false, subscription: false },
          { model: 'z-ai/glm-5.3-flash', name: 'GLM 5.3 Flash', provider: 'openrouter', cost: Math.round((cost - part(0.6)) * 100) / 100, ...io(0.25), sessions: Math.round(chats * 0.3), bots: ['Sage'], estimated: false, subscription: false },
          { model: 'gpt-5.5', name: 'GPT-5.5', provider: 'openai-codex', cost: 0, ...io(0.35), sessions: chats - Math.round(chats * 0.4) - Math.round(chats * 0.3), bots: ['Echo'], estimated: false, subscription: true },
        ]
        if (q.get('summary') === 'subscription') {
          return { ...subscription, spend: { days, cost, estimated: false, top: models.filter((m) => m.cost > 0).map((m) => ({ name: m.name, cost: m.cost })) } }
        }
        const keyUsed = Math.round((range(90).cost + 0.4) * 100) / 100  // the key is a little older than 90 days
        return {
          days, since, daily, billed: { source: 'openrouter', exact: true },
          total: { cost, tokens: allTokens, sessions: chats, estimated: false },
          models,
          bots: [
            { profile: 'maestro', name: 'Maestro', cost: part(0.4), tokens: toks(0.25), sessions: Math.round(chats * 0.25) },
            { profile: 'atlas', name: 'Atlas', cost: Math.round((part(0.6) - part(0.4)) * 100) / 100, tokens: toks(0.4) - toks(0.25), sessions: Math.round(chats * 0.4) - Math.round(chats * 0.25) },
            { profile: 'sage', name: 'Sage', cost: models[1]!.cost, tokens: toks(0.25), sessions: Math.round(chats * 0.3) },
            { profile: 'echo', name: 'Echo', cost: 0, tokens: allTokens - toks(0.4) - toks(0.25), sessions: models[2]!.sessions },
          ],
          openrouter: { valid: true, usage: keyUsed, limit: 50, remaining: Math.round((50 - keyUsed) * 100) / 100 },
          subscription,
        }
      }
      case '/api/interim':
        return { interim: [] }
      case '/api/reactions':
        return { reactions: this.reactions[q.get('profile') ?? ''] ?? {} }
      case '/api/reactions/toggle': {
        const map = (this.reactions[body.profile] ??= {})
        const list = (map[body.key] ??= [])
        const at = list.findIndex((r) => r.emoji === body.emoji && r.actor === 'user')
        if (at >= 0) list.splice(at, 1)
        else list.push({ emoji: body.emoji, actor: 'user' })
        return { ok: true, on: at < 0 }
      }
      case '/api/messages/delete':
        return { ok: true }
      case '/api/workflows':
        return { workflows: this.wf.workflows, runs: this.wf.runs, live: Object.values(this.wf.live) }
      case '/api/workflows/save': {
        const w = { ...body.workflow, updated: Date.now() / 1000 }
        this.wf.workflows = this.wf.workflows.some((x) => x.id === w.id) ? this.wf.workflows.map((x) => (x.id === w.id ? w : x)) : [...this.wf.workflows, w]
        return { workflow: w }
      }
      case '/api/workflows/delete':
        this.wf.workflows = this.wf.workflows.filter((x) => x.id !== body.id)
        delete this.wf.live[body.id]
        return { ok: true }
      case '/api/workflows/versions':
        return { versions: [] }
      case '/api/workflows/media-models':
        return { image: [{ id: 'openai', name: 'OpenAI', ready: true, models: [{ id: 'gpt-image-2', name: 'GPT Image 2' }] }], video: [] }
      case '/api/workflows/run': {
        const w = this.wf.workflows.find((x) => x.id === body.id)
        if (!w) return { error: 'That workflow no longer exists.' }
        const run = { id: `run-${Date.now()}`, workflow: w.id, name: w.name, reason: 'manual', state: 'running', started: Date.now() / 1000, lead: w.lead,
          steps: Object.fromEntries(w.nodes.slice(0, 1).map((n: any) => [n.id, { state: 'running' }])) }
        this.wf.live[w.id] = run
        this.emit({ type: 'workflow.run', run } as HubMessage)
        return { ok: true }
      }
      case '/api/workflows/stop': {
        const run = Object.values(this.wf.live).find((r) => r.id === body.run)
        if (run) {
          delete this.wf.live[run.workflow]
          const done = { ...run, state: 'stopped', finished: Date.now() / 1000 }
          this.wf.runs[run.workflow] = [done, ...(this.wf.runs[run.workflow] ?? [])]
          this.emit({ type: 'workflow.run', run: done } as HubMessage)
        }
        return { ok: !!run }
      }
      case '/api/workflows/answer':
        return { ok: true }
      case '/api/routines':
        return { routines: demoRoutines(q.get('profile') ?? '') }
      case '/api/routines/all':
        return { routines: this.bots.flatMap((b) => demoRoutines(b.profile)), failed: [], offset: demoOffset(), models: DEMO_MODELS,
          own: Object.fromEntries(this.bots.map((b) => [b.profile, 'gpt-6-luna'])) }
      case '/api/routines/toggle':
      case '/api/routines/run':
      case '/api/routines/dismiss':
      case '/api/routines/delete':
      case '/api/routines/save':
        return this.routine(path.split('/').pop()!, body)
      case '/api/routines/suggest':
        await new Promise((r) => setTimeout(r, 900))
        return { routine: { name: 'Fight video ideas', prompt: 'Look at this week’s fights and what people talk about, then give me 5 video ideas, each with a hook and why it could work.',
          when: '0 17 * * 5', profile: 'riff', why: 'Riff already writes your hooks.', same: null, model: null } }
      case '/api/skills/toggle':
        for (const n of body.names) this.skillsOff[body.on ? 'delete' : 'add'](n)
        return this.rest(`/api/skills?profile=${body.profile}`)
      case '/api/skills':
        return {
          skills: [
            { name: 'shift-handover', description: 'Learned from chats: turn the day\u2019s notes into a handover summary.', source: 'bot', category: '', path: '' },
            { name: 'home-lights', description: 'Control the room lights by scene or brightness.', source: 'external', category: 'home', path: '' },
            { name: 'bag-calculator', description: 'Work out baggage allowance and excess fees.', source: 'external', category: 'work', path: '' },
            { name: 'routines', description: 'Create, pause and edit scheduled jobs.', source: 'shared', category: 'core', path: '' },
            { name: 'web-research', description: 'Search, read and cite sources.', source: 'shared', category: 'core', path: '' },
            { name: 'docx', description: 'Read and write Word documents.', source: 'bot', builtin: true, category: 'productivity', path: '' },
            { name: 'arxiv', description: 'Find papers.', source: 'bot', builtin: true, category: 'research', path: '' },
          ].map((s) => ({ ...s, on: !this.skillsOff.has(s.name) })),
        }
      case '/api/connectors/overview':
        return { connectors: [
          { name: 'composio', kind: 'mcp', bots: [{ profile: 'maestro', signedIn: true, on: true }, { profile: 'scout', signedIn: false, on: true }, { profile: 'echo', signedIn: true, on: false }] },
          { name: 'gmail', kind: 'plugin', bots: [{ profile: 'maestro', signedIn: true, on: true }] },
        ] }
      case '/api/connectors':
        return {
          hosted: DEMO_APPS.map((a) => ({ ...a })),
          catalog: [],
          plugins: [],
          connectors: [
            { name: 'gmail', enabled: true, transport: 'http' },
            { name: 'notion', enabled: true, transport: 'http' },
            { name: 'github', enabled: false, transport: 'stdio' },
          ],
          toolsets: [
            { name: 'memory', label: 'Memory', enabled: true, description: 'Long-term memory' },
            { name: 'web', label: 'Web', enabled: true, description: 'Search and read the web' },
            { name: 'computer', label: 'Computer', enabled: false, description: 'Control this PC' },
          ],
        }
      case '/api/connectors/connect': {
        const app = DEMO_APPS.find((a) => a.slug === body.slug)
        if (app) app.connected = true
        return { settled: true, state: 'connected' }
      }
      case '/api/abilities':
        if (body?.approvals) this.approvals = body.approvals
        return this.permission(body?.profile ?? q.get('profile') ?? 'default', body)
      case '/api/restart':
        if (body?.what) return { what: body.what, state: 'waiting', message: `Waiting for ${this.bots[1]?.name ?? 'a bot'} to finish`, started: 1 }
        return { started: 1, ...(body?.cancel ? { state: 'done', message: 'Not restarted.' } : {}) }
      case '/api/permissions':
        return { bots: this.bots.map((b) => this.permission(b.profile)) }
      case '/api/library':
        return { items: DEMO_FILES[q.get('profile') ?? ''] ?? [] }
      case '/api/unfurl':
        return { url: q.get('url'), title: 'Example Air Filter Smart Air Purifier', description: 'Covers large rooms, quiet sleep mode, washable pre-filter.', site: 'example.com', image: null, favicon: null }
      case '/api/bots': {
        const b = this.bots.find((x) => x.profile === body.profile)
        if (b) Object.assign(b, body.meta ?? {}, body.description !== undefined ? { description: body.description } : {})
        this.emit({ type: 'roster' })
        return { ok: true }
      }
      case '/api/bots/maker/start':
        return { covered: /recipe|cook|dinner/i.test(body.text) ? { profile: this.bots[1]?.profile, name: this.bots[1]?.name, job: 'Recipes and what to cook' } : null }
      case '/api/bots/maker/draft':
        return { card: DEMO_CARD, notes: [], test: { reaches: 9, of: 10, takes: [], dropped: [] },
          questions: body.answers ? [] : [{ ask: 'Which costs should it keep?', options: ['Everything for the car', 'Only fuel and repairs'], guess: 'Everything for the car' }] }
      case '/api/bots/maker/check':
        return { card: body.card, problems: [], notes: [], test: { reaches: 9, of: 10, dropped: [],
          takes: /insurance|euros/.test(body.card.examples.join()) ? [] : [{ bot: this.bots[1]?.profile, name: this.bots[1]?.name, text: 'what did I spend on food' }] } }
      case '/api/bots/new': {
        if (body.card) Object.assign(body, { name: body.card.name, role: body.card.role, section: body.card.group || null })
        const profile = String(body.name).toLowerCase().replace(/[^a-z0-9]+/g, '-')
        this.bots.push(bot(profile, body.name, body.role || 'Specialist', body.section ?? null, body.color ?? '#905AFB', body.shape ?? 'disc', { preview: null, ...(body.model?.model ? { model: body.model, models: { mode: 'single' as const, fast: body.model, deep: body.model } } : {}) }))
        this.emit({ type: 'roster' })
        return { ok: true, profile }
      }
      case '/api/bots/models': {
        const b = this.bots.find((x) => x.profile === body.profile)
        if (b) {
          b.models = body.models
          b.model = body.models.mode === 'deep' ? body.models.deep : body.models.fast
        }
        this.emit({ type: 'roster' })
        return { ok: true, models: body.models }
      }
      case '/api/bots/quick': {
        const b = this.bots.find((x) => x.profile === body.profile)
        if (b) b.quick = body.on
        return { ok: true, quick: body.on }
      }
      case '/api/bots/thinking': {
        const b = this.bots.find((x) => x.profile === body.profile)
        if (b && (body.tier === 'fast' || body.tier === 'deep')) b.tierThinking = { ...b.tierThinking, [body.tier]: body.level }
        else if (b) b.thinking = body.level
        this.emit({ type: 'roster' })
        return { ok: true, level: body.level, note: 'all of this bot\'s chats and routines' }
      }
      case '/api/sections':
        this.sections = body.sections
        this.emit({ type: 'roster' })
        return { ok: true, sections: this.sections }
      case '/api/sections/edit': {
        const { action, name } = body
        const to = String((action === 'add' ? name : body.to) ?? '').trim().slice(0, 40)
        if (action !== 'delete') {
          if (!to) throw new Error('Enter a group name.')
          const taken = this.sections.find((s) => s.toLowerCase() === to.toLowerCase() && (action === 'add' || s !== name))
          if (taken) throw new Error(`There is already a group called ${taken}.`)
        }
        this.sections = action === 'add' ? [...this.sections, to]
          : action === 'delete' ? this.sections.filter((s) => s !== name)
            : this.sections.map((s) => (s === name ? to : s))
        if (action !== 'add') for (const item of this.bots) if (item.section === name) item.section = action === 'rename' ? to : null
        this.emit({ type: 'roster' })
        return { ok: true, sections: this.sections }
      }
      case '/api/roster/move': {
        const { id, before, section } = body
        if (id === before) return { ok: true }
        if (body.kind === 'group') {
          const groups = this.sections.filter((name) => name !== id)
          groups.splice(before ? groups.indexOf(before) : groups.length, 0, id)
          this.sections = groups
        } else {
          const moving = this.bots.find((item) => item.profile === id)
          if (!moving) return { error: 'Unknown bot' }
          const peers = this.bots.filter((item) => item !== moving && !item.hidden && !item.featured &&
            (this.sections.includes(item.section ?? '') ? item.section : null) === section)
          peers.sort((a, b) => (a.order || Infinity) - (b.order || Infinity))
          peers.splice(before ? peers.findIndex((item) => item.profile === before) : peers.length, 0, moving)
          Object.assign(moving, { section, featured: false })
          peers.forEach((item, index) => { item.order = index + 1 })
        }
        this.emit({ type: 'roster' })
        return { ok: true }
      }
      case '/api/user':
        return { ok: true, user: body }
      case '/api/workflows':
        return { workflows: [], runs: {}, live: [] }
      case '/api/chat/next': return { text: 'Can you show me an example?' }
      case '/api/chat/send':
        if (/\b(build|plan|design|create)\b/i.test(String(body.text ?? '')) && !/@/.test(String(body.text ?? ''))) void this.workflow(body)
        else void this.reply(body)
        return { ok: true, inputId: `demo${this.turn}`, sessionId: body.sessionId, tier: body.tier === 'deep' ? 'deep' : 'fast', reason: 'demo', sentText: body.text }
      default:
        return {}
    }
  }

  async call(profile: string, method: string, params: Record<string, any>): Promise<any> {
    switch (method) {
      case 'session.list':
        return { sessions: [{ id: `demo-${profile}` }] }
      case 'session.resume': {
        // Paged like the hub (history_pages.py): the newest `tail` rows from the start of a turn.
        const rows = this.resetProfiles.has(profile) ? [] : HISTORY[profile] ?? []
        const cut = typeof params.tail === 'number' && rows.length > params.tail ? turnStart(rows, rows.length - params.tail) : 0
        return { session_id: `demo-${profile}`, messages: rows.slice(cut), older: cut, execution_generation: 1, revision: 1 }
      }
      case 'hub.history.preview': return { messages: (HISTORY[profile] ?? []).slice(-6) }
      case 'hub.history.older': {
        const rows = HISTORY[profile] ?? []
        const before = Math.min(Number(params.before) || 0, rows.length)
        const keep = Number(params.keep) || 80
        const start = before > keep ? turnStart(rows, before - keep) : 0
        return { messages: rows.slice(start, before), older: start }
      }
      case 'session.mutate':
        if (params.operation === 'reset') this.resetProfiles.add(profile)
        return { ok: true }
      case 'session.interrupt':
        this.running[profile] = false
        return { ok: true }
      case 'clarify.respond':
      case 'approval.respond': {
        const next = this.askQueue[profile]?.shift()
        if (next) {
          setTimeout(() => this.event(profile, 'clarify.request', { prompt_id: `p${this.turn}${this.askQueue[profile]?.length}`, ...next }), 400)
          return { ok: true }
        }
        void this.afterChoice(profile, String(params.answer ?? params.choice))
        return { ok: true }
      }
        return { ok: true }
      default:
        return {}
    }
  }

  async upload(file: Blob, name: string) {
    return { id: `up${Date.now()}`, name, mime: file.type || 'application/octet-stream', size: file.size, url: URL.createObjectURL(file) }
  }

  private event(profile: string, type: string, payload: Record<string, any> = {}) {
    this.emit({ type: 'event', profile, event: { type, session_id: `demo-${profile}`, execution_generation: 1, payload } })
  }

  private async stream(profile: string, text: string) {
    const parts = text.match(/\S+\s*|\s+/g) ?? [text]
    for (const part of parts) {
      if (!this.running[profile]) break
      this.event(profile, 'message.delta', { text: part })
      await wait(14 + Math.random() * 26)
    }
  }

  private async reply(body: { profile: string; text: string }) {
    const { profile, text } = body
    this.running[profile] = true
    HISTORY[profile] = [...(HISTORY[profile] ?? []), u(text, 0)]
    await wait(180)
    this.event(profile, 'message.start')
    await wait(500)
    const lowered = text.toLowerCase()
    const mention = /@([\w-]+)/.exec(lowered)?.[1]
    const target = mention && this.bots.find((b) => b.profile === mention || b.name.toLowerCase() === mention)
    let answer = REPLIES[this.turn++ % REPLIES.length]
    if (target && target.profile !== profile) {
      const callId = `call${this.turn}`
      this.event(profile, 'tool.start', { tool_name: 'message_agent', tool_call_id: callId, args: { target: target.profile, message: text } })
      await wait(1100)
      this.event(profile, 'tool.complete', { tool_call_id: callId, result: JSON.stringify({ to: target.profile, reply: `Got it. ${target.name} here: this is handled, details are in my chat.`, status: 'settled' }) })
      answer = `@${target.profile} picked it up and confirmed. I will tell you when the result lands.`
    } else if (/\b(trip|plan)\b/.test(lowered)) {
      // A set of questions, sent one by one like Hermes' gateway does (KHA-88: "1/2", then "2/2").
      const questions = [
        { question: 'Where would you be flying from?', choices: ['Oslo\nSearch flights from OSL', 'Riga\nSearch flights from RIX'] },
        { question: 'When do you want to go, and for how many nights?' },
      ]
      this.event(profile, 'tool.start', { tool_name: 'clarify', tool_call_id: `call${this.turn}`, args: { questions } })
      this.askQueue[profile] = questions.slice(1)
      this.event(profile, 'clarify.request', { prompt_id: `p${this.turn}a`, ...questions[0] })
      return
    } else if (/\b(choose|option|which)\b/.test(lowered)) {
      this.event(profile, 'clarify.request', { prompt_id: `p${this.turn}`, question: 'Which one should I go with?', choices: ['Local model', 'Codex', 'Decide for me'] })
      return
    } else if (/\b(search|find|look up)\b/.test(lowered)) {
      const callId = `call${this.turn}`
      this.event(profile, 'tool.start', { tool_name: 'web_search', tool_call_id: callId, args: { query: text } })
      await wait(900)
      this.event(profile, 'tool.complete', { tool_call_id: callId, result: '3 results' })
      answer = 'I found it. The best match is the [Example Air Filter](https://example.com/air-filter) at 129 USD, in stock with delivery on Thursday.'
    }
    await this.stream(profile, answer)
    const stopped = !this.running[profile]
    this.running[profile] = false
    HISTORY[profile].push(a(answer, 0))
    this.event(profile, 'message.complete', stopped ? { status: 'interrupted' } : { status: 'complete' })
  }

  /** A live team workflow for the Canvas preview: the lead hands parts to two teammates, one of them hands a
   *  part on, steps run, answers come back, the lead sums up. Same events and stored rows as the real hub. */
  private async workflow(body: { profile: string; text: string }) {
    const lead = body.profile
    const name = (p: string) => this.bots.find((b) => b.profile === p)?.name ?? p
    const others = this.bots.map((b) => b.profile).filter((p) => p !== lead && p !== 'lumen')
    const pool = [...others]
    const take = (want: string) => {
      const i = pool.indexOf(want)
      return (i >= 0 ? pool.splice(i, 1)[0] : pool.shift()) ?? want
    }
    const [first, second, third] = [take('riff'), take('atlas'), take('sage')]
    const n = ++this.turn
    const rows = (p: string) => (HISTORY[p] ??= [])
    const tool = (p: string, id: string, toolName: string, args: Record<string, any>, result: string, ms: number) => async () => {
      rows(p).push(a('', 0, { tool_calls: [{ id, function: { name: toolName, arguments: JSON.stringify(args) } }] }))
      this.event(p, 'tool.start', { tool_name: toolName, tool_call_id: id, args })
      await wait(ms)
      rows(p).push({ role: 'tool', tool_call_id: id, content: result, timestamp: now() })
      this.event(p, 'tool.complete', { tool_call_id: id, result })
    }
    const hand = async (from: string, to: string, message: string) => {
      const id = `wf${n}-${from}-${to}`
      const queued = JSON.stringify({ status: 'queued', to: `@${to}`, delivery_id: id, process_id: `proc_${id}` })
      await tool(from, id, 'message_agent', { target: to, message, expects_reply: true }, queued, 300)()
      return id
    }
    const answer = (from: string, to: string, id: string, reply: string) => {
      rows(to).push({ role: 'user', display_kind: 'process_complete', timestamp: now(),
        text: `[IMPORTANT: Background process proc_${id} completed normally (exit code 0).\nOutput:\n${JSON.stringify({ reply, status: 'settled', delivery_id: id })}\n]` })
      void from
    }
    const turn = async (p: string, from: string, message: string, work: () => Promise<string>) => {
      rows(p).push({ role: 'user', display_kind: 'internal_notification', text: `Message from ${name(from)} (@${from}): ${message}`, timestamp: now() })
      this.running[p] = true
      this.event(p, 'message.start')
      await wait(500)
      const reply = await work()
      rows(p).push(a(reply, 0))
      await this.stream(p, reply)
      this.running[p] = false
      this.event(p, 'message.complete', { status: 'complete' })
      return reply
    }
    const todos = (done: number) => this.event(lead, 'todo.updated', { todos: [
      { content: 'Split the work', status: done > 0 ? 'completed' : 'in_progress' },
      { content: `${name(first)}: the words`, status: done > 1 ? 'completed' : 'pending' },
      { content: `${name(second)}: the research`, status: done > 2 ? 'completed' : 'pending' },
      { content: 'Put it together', status: done > 3 ? 'completed' : 'pending' },
    ] })

    rows(lead).push(u(body.text, 0))
    this.running[lead] = true
    await wait(200)
    this.event(lead, 'message.start')
    todos(0)
    await wait(700)
    const plan = `On it. ${name(first)} takes the words, ${name(second)} the research, and I'll put it together.`
    rows(lead).push(a(plan, 0))
    this.event(lead, 'message.interim', { text: plan })
    await wait(600)
    const toFirst = await hand(lead, first, `Write the words for: ${body.text}. Keep it short.`)
    const toSecond = await hand(lead, second, `Research what we need for: ${body.text}. Three options with prices.`)
    todos(1)
    await this.stream(lead, `${name(first)} and ${name(second)} are on it. I'll tell you when it's ready.`)
    rows(lead).push(a(`${name(first)} and ${name(second)} are on it. I'll tell you when it's ready.`, 0))
    this.running[lead] = false
    this.event(lead, 'message.complete', { status: 'complete' })

    const firstDone = (async () => {
      await wait(900)
      const reply = await turn(first, lead, `Write the words for: ${body.text}. Keep it short.`, async () => {
        await tool(first, `wf${n}-s1`, 'web_search', { query: `${body.text} examples` }, '5 results', 2600)()
        await hand(first, third, 'Check the rhymes in this draft: "Turn it up, let it run".')
        return `Draft done. I asked ${name(third)} to check the rhymes.`
      })
      void reply
      const toThird = `wf${n}-${first}-${third}`
      await wait(600)
      await turn(third, first, 'Check the rhymes in this draft: "Turn it up, let it run".', async () => {
        await tool(third, `wf${n}-r1`, 'read_file', { path: 'rhymes.md' }, 'rhymes.md (40 lines)', 2400)()
        await tool(third, `wf${n}-r2`, 'memory_search', { query: 'style notes' }, '2 notes', 1800)()
        return 'Rhymes check out. One fix: "run" to "fun".'
      })
      answer(third, first, toThird, 'Rhymes check out. One fix: "run" to "fun".')
      this.running[first] = true
      this.event(first, 'message.start')
      await wait(500)
      const final = 'Final words: "Turn it up, let it be fun." Ready for the app.'
      rows(first).push(a(final, 0))
      await this.stream(first, final)
      this.running[first] = false
      this.event(first, 'message.complete', { status: 'complete' })
      answer(first, lead, toFirst, final)
    })()
    const secondDone = (async () => {
      await wait(1400)
      await turn(second, lead, `Research what we need for: ${body.text}. Three options with prices.`, async () => {
        await tool(second, `wf${n}-b1`, 'browser_navigate', { url: 'https://www.example.com/music-apis' }, 'Opened', 2800)()
        await tool(second, `wf${n}-b2`, 'browser_snapshot', {}, 'Page text (3 plans)', 2200)()
        await tool(second, `wf${n}-b3`, 'web_extract', { urls: ['https://docs.example.com/pricing'] }, 'Free, 9 USD, 29 USD plans', 2600)()
        return 'Three options: Free (limited), 9 USD a month, 29 USD a month. The 9 USD plan fits.\n\n```canvas\nresult: The 9 USD plan fits.\nchart: bar\ntitle: Monthly prices\nlabels: Free, Basic, Pro\nvalues: 0, 9, 29\nunit: USD\n```'
      })
      answer(second, lead, toSecond, 'Three options: Free (limited), 9 USD a month, 29 USD a month. The 9 USD plan fits.')
    })()
    await Promise.all([firstDone, secondDone])
    await wait(800)
    this.running[lead] = true
    this.event(lead, 'message.start')
    todos(3)
    await wait(900)
    const summary = `It's ready. ${name(first)} wrote the words ("Turn it up, let it be fun.") and ${name(second)} found the 9 USD a month plan as the best fit.`
    rows(lead).push(a(summary, 0))
    await this.stream(lead, summary)
    todos(4)
    this.running[lead] = false
    this.event(lead, 'message.complete', { status: 'complete' })
  }

  /** Questions of a set still to ask, one at a time. */
  private askQueue: Record<string, { question: string; choices?: string[] }[]> = {}

  private async afterChoice(profile: string, choice: string) {
    this.running[profile] = true
    await wait(300)
    await this.stream(profile, `Going with **${choice}**. I will set it up now and report back.`)
    this.running[profile] = false
    this.event(profile, 'message.complete', { status: 'complete' })
  }
}
