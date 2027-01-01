/** Settings > Permissions: every bot on one page, what it may do without asking, and the yeses that still count. */
import { useCallback, useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { keptRead, read } from '../lib/settingsReads'
import { ACTING, COMPUTER, actingPatch, grantLine, grantScope, permissionSummary, permissionsFrom, type BotPermissions, type Grant } from '../lib/permissions'
import { Avatar } from './Avatar'
import { Dropdown } from './Dropdown'

export function GrantList({ grants, busy, onDrop }: { grants: Grant[]; busy: boolean; onDrop: (covers: string) => void }) {
  if (!grants.length) return null
  return (
    <ul className="perm-grants" aria-label="Allowed for longer">
      {grants.map((g) => (
        <li key={`${g.covers}|${g.scope}|${g.at}`}>
          <span>{grantLine(g)}<small>{grantScope(g)}</small></span>
          <button type="button" className="icon-btn ghost sm" disabled={busy} onClick={() => onDrop(g.covers)} aria-label={`Ask again before ${g.covers}`} title="Ask again"><X size={14} /></button>
        </li>
      ))}
    </ul>
  )
}

const listFrom = (r: { bots?: unknown[] }) => (r.bots ?? []).map(permissionsFrom).filter((p): p is BotPermissions => p !== null)

export function PermissionsSettings() {
  const bots = useGroove((s) => s.bots)
  const [rows, setRows] = useState<BotPermissions[] | null>(() => { const was = keptRead<{ bots?: unknown[] }>('/api/permissions'); return was ? listFrom(was) : null })
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(() => read<{ bots?: unknown[] }>('/api/permissions').then(
    (r) => setRows(listFrom(r)),
    (e: Error) => setError(e.message)), [])
  useEffect(() => {
    void load()
    return hub.on((msg) => { if (msg.type === 'permissions') void load() })
  }, [load])
  const update = async (profile: string, patch: Record<string, unknown>) => {
    setBusy(profile)
    setError('')
    try {
      const next = permissionsFrom(await hub.rest('/api/abilities', { profile, ...patch }))
      if (next) setRows((all) => (all ?? []).map((r) => (r.profile === profile ? next : r)))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  const shown = bots.filter((b) => !b.hidden).map((bot) => ({ bot, p: rows?.find((r) => r.profile === bot.profile) })).filter((x) => x.p)
  return (
    <div className="perm-page">
      <p className="page-note-line">A change counts from the bot's next step, also while it is working. A card from the Vault always follows the Vault's limits, whatever you pick here.</p>
      {error && <p className="error-line" role="alert">{error}</p>}
      {!rows && !error && <p className="page-note-line" role="status">Loading…</p>}
      {shown.map(({ bot, p }) => {
        const sum = permissionSummary(p!)
        return (
          <div key={bot.profile} className="perm-bot">
            <div className="perm-head">
              <Avatar bot={bot} size={30} rest />
              <strong>{bot.name}</strong>
              <span className={`perm-pill ${sum.level}`}>{sum.text}</span>
            </div>
            <div className="perm-row">
              <span>Sending, buying and deleting</span>
              <Dropdown label={`${bot.name}: sending, buying and deleting`} disabled={busy === bot.profile} value={p!.acting} options={ACTING}
                onChange={(v) => void update(bot.profile, actingPatch(v, p!.acting))} />
            </div>
            <div className="perm-row">
              <span>Commands and computer steps</span>
              <Dropdown label={`${bot.name}: commands and computer steps`} disabled={busy === bot.profile} value={p!.computer} options={COMPUTER}
                onChange={(v) => void update(bot.profile, { approvals: v })} />
            </div>
            <GrantList grants={p!.grants} busy={busy === bot.profile} onDrop={(covers) => void update(bot.profile, { dropGrant: covers })} />
          </div>
        )
      })}
    </div>
  )
}
