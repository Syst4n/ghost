import { useCallback, useEffect, useState } from 'react'
import { hub, computerWord } from '../lib/hub'
import { useGroove } from '../lib/store'
import { ACTING, COMPUTER, actingPatch, permissionsFrom } from '../lib/permissions'
import { Dropdown } from './Dropdown'
import { GrantList } from './Permissions'

interface Abilities {
  settings: { actions: string; editBots: string; planning: string }
  browser: { mode: string; ours: boolean }
  guard: { installed: boolean; configured?: boolean; error?: string }
  approvals?: { mode: 'manual' | 'smart' | 'off' }
}

const browserModes = { own: 'Ghost Bot browser (all bots share sign-ins)', chrome: 'Use my Chrome profile', fresh: 'Temporary browser' }
const opts = (map: Record<string, string>) => Object.entries(map).map(([value, label]) => ({ value, label }))

/** One setting: the label and its explanation on the left, the control on its own line on narrow screens. */
function Setting({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="ability-row">
      <div className="ability-text">
        <span className="ability-label">{label}</span>
        {hint && <span className="ability-hint">{hint}</span>}
      </div>
      <div className="ability-control">{children}</div>
    </div>
  )
}

export function BotAbilities({ profile }: { profile: string }) {
  const [abilities, setAbilities] = useState<Abilities>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const say = useGroove((s) => s.say)
  const search = new URLSearchParams({ profile }).toString()

  useEffect(() => {
    if (hub.demo) return
    let cancelled = false
    hub.rest<Abilities>(`/api/abilities?${search}`).then(
      (data) => { if (!cancelled) setAbilities(data) },
      (e: Error) => { if (!cancelled) setError(e.message) },
    )
    return () => { cancelled = true }
  }, [search])

  async function update(patch: Record<string, unknown>) {
    setBusy(true)
    setError('')
    try {
      setAbilities(await hub.rest<Abilities>('/api/abilities', { profile, ...patch }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function signIn() {
    setBusy(true)
    setError('')
    try {
      await hub.rest('/api/abilities/browser/open', { profile })
      say(`Browser opened on the Ghost Bot ${computerWord()}. Close its window when you finish signing in.`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (hub.demo) return <p className="phone-caption">Pair with Ghost Bot to manage bot abilities.</p>
  if (!abilities) return <p className="phone-caption" role="status">{error || 'Loading abilities…'}</p>

  const { settings, browser, guard } = abilities
  const mine = permissionsFrom(abilities)!
  const acting = ACTING.find((a) => a.value === mine.acting)!
  const computer = COMPUTER.find((c) => c.value === mine.computer)!
  return (
    <div className="bot-abilities">
      <div className="card ability-card">
        <Setting label="Sending, buying and deleting" hint={acting.hint}>
          <Dropdown label="Sending, buying and deleting" disabled={busy} value={mine.acting} options={ACTING} onChange={(v) => void update(actingPatch(v, mine.acting))} />
        </Setting>
        <GrantList grants={mine.grants} busy={busy} onDrop={(covers) => void update({ dropGrant: covers })} />
        <Setting label="Commands and computer steps" hint={profile === 'default' ? `${computer.hint} Also on Discord and Telegram.` : computer.hint}>
          <Dropdown label="Commands and computer steps" disabled={busy} value={mine.computer} options={COMPUTER} onChange={(v) => void update({ approvals: v })} />
        </Setting>
        <Setting label="Browser" hint={browser.mode === 'own' ? 'Sign in once here and every bot is signed in. Close the window when you finish.' : undefined}>
          <Dropdown label="Browser" disabled={busy} value={browser.mode} options={opts(browserModes)} onChange={(v) => void update({ browser: v })} />
        </Setting>
        {browser.mode === 'own' && (
          <Setting label={`Sign in on the ${computerWord()}`}>
            <button className="pill-btn sm" disabled={busy} onClick={() => void (browser.ours ? signIn() : update({ browser: 'own' }))}>
              {browser.ours ? 'Open browser' : 'Use separate profile'}
            </button>
          </Setting>
        )}
        <Setting label="Planning" hint="Shows a short plan before multi-step work.">
          <Dropdown label="Planning" disabled={busy} value={settings.planning} options={opts({ auto: 'Automatic', always: 'Always', off: 'Off' })} onChange={(v) => void update({ settings: { planning: v } })} />
        </Setting>
        <Setting label="Editing bots" hint="Requests to change a bot’s job, role or model.">
          <Dropdown label="Editing bots" disabled={busy} value={settings.editBots} options={opts({ ask: 'Ask Every Time', allow: 'Allow (set up the team itself)', block: 'Block requests' })} onChange={(v) => void update({ settings: { editBots: v } })} />
        </Setting>
      </div>
      {(error || guard.error) && <p className="error-line" role="alert">{error || guard.error}</p>}
    </div>
  )
}

interface EditRequest {
  id: string
  actor: string
  target: string
  command: 'set-permission' | 'set-model' | 'set-job' | 'set-role' | 'set-name' | 'create'
  role?: string
  value?: string
  provider?: string
  model?: string
}

/** "Sending, buying and deleting: Allow": a permission another bot asks you to change. */
function permissionChange(what = '', level = ''): string {
  if (what === 'acting') return `Sending, buying and deleting: ${ACTING.find((a) => a.value === level)?.label ?? level}`
  return `Commands and computer steps: ${COMPUTER.find((c) => c.value === ({ ask: 'manual', risky: 'smart', allow: 'off' } as Record<string, string>)[level])?.label ?? level}`
}

export function BotEditApproval() {
  const [items, setItems] = useState<EditRequest[]>([])
  const [busy, setBusy] = useState(false)
  const bots = useGroove((s) => s.bots)
  const say = useGroove((s) => s.say)
  const load = useCallback(async () => {
    const data = await hub.rest<{ items: EditRequest[] }>('/api/bot-edits')
    setItems(data.items ?? [])
  }, [])

  useEffect(() => {
    if (hub.demo) return
    const refresh = () => { void load().catch(() => {}) }
    const unsub = hub.on((msg) => { if (msg.type === 'bot-edits') refresh() })
    const interval = window.setInterval(refresh, 15000)
    refresh()
    return () => { unsub(); window.clearInterval(interval) }
  }, [load])

  const edit = items[0]
  if (!edit) return null
  const name = (profile: string) => bots.find((b) => b.profile === profile)?.name ?? profile
  const title = { 'set-job': 'job', 'set-role': 'role', 'set-model': 'model', 'set-name': 'name', 'set-permission': 'permissions', create: '' }[edit.command]

  async function decide(choice: 'approve' | 'deny') {
    setBusy(true)
    try {
      await hub.rest('/api/bot-edits', { id: edit.id, choice })
      say(choice === 'approve' ? 'Bot updated.' : 'Bot edit declined.')
    } catch (e) {
      say((e as Error).message)
    } finally {
      await load().catch(() => {})
      setBusy(false)
    }
  }

  return (
    <section className="card bot-edit-approval" aria-label="Bot edit request">
      <strong>{edit.command === 'create'
        ? `${name(edit.actor)} wants to add a new bot: ${edit.target} (${edit.role ?? ''})`
        : `${name(edit.actor)} requests a change to ${name(edit.target)}’s ${title}`}</strong>
      <p className="selectable">{edit.command === 'set-model' ? `${edit.provider} · ${edit.model}` : edit.command === 'set-permission' ? permissionChange(edit.role, edit.value) : edit.value}</p>
      <div className="dialog-foot">
        <button className="pill-btn" disabled={busy} onClick={() => void decide('deny')}>Decline</button>
        <button className="pill-btn primary" disabled={busy} onClick={() => void decide('approve')}>Approve change</button>
      </div>
    </section>
  )
}
