/** Two safe restarts (Settings > This PC). Each waits until no bot is replying and says what it waits for. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { keptRead, read } from '../lib/settingsReads'
import { RESTARTS, afterReconnect, restartBusy, type RestartStatus, type RestartWhat } from '../lib/restart'

export function RestartCard() {
  const conn = useGroove((s) => s.conn)
  const [status, setStatus] = useState<RestartStatus | null>(() => keptRead<RestartStatus>('/api/restart') ?? null)
  const last = useRef<RestartStatus | null>(null)
  const take = useCallback((now: RestartStatus) => { last.current = afterReconnect(last.current, now); setStatus(last.current) }, [])
  useEffect(() => {
    if (conn === 'open' || conn === 'demo') read<RestartStatus>('/api/restart').then(take, () => {})
    return hub.on((msg) => { if (msg.type === 'restart') take({ ...msg, started: last.current?.started } as RestartStatus) })
  }, [conn, take])
  const busy = restartBusy(status)
  const ask = (body: { what: RestartWhat } | { cancel: true }) =>
    hub.rest<RestartStatus>('/api/restart', body).then(take, (e: Error) => take({ state: 'failed', message: e.message }))
  return (
    <div className="card ability-card restart-card">
      <p className="ability-hint">Jobs, rules, skills and permissions count from the bot's next message: no restart needed for those.</p>
      {RESTARTS.map((r) => {
        const mine = status?.what === r.what
        return (
          <div className="ability-row" key={r.what}>
            <div className="ability-text">
              <span className="ability-label">{r.title}</span>
              <span className="ability-hint" role={mine ? 'status' : undefined}>{(mine && status?.message) || r.hint}</span>
            </div>
            <div className="ability-control">
              {mine && status?.state === 'waiting'
                ? <button className="pill-btn sm" onClick={() => void ask({ cancel: true })}>Cancel</button>
                : <button className="pill-btn sm" disabled={busy} onClick={() => void ask({ what: r.what })}>
                  {mine && busy ? <><Loader2 size={14} className="spin" /> Restarting</> : 'Restart when quiet'}
                </button>}
            </div>
          </div>
        )
      })}
    </div>
  )
}
