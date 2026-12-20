/** Settings → Usage and costs (PC and web): spend per day, per model and per bot, as bars. Twin of the iPhone's
 *  Usage screen; both read `/api/usage` and shape it with lib/usage.ts. */
import { useEffect, useState } from 'react'
import { hub, computerWord } from '../lib/hub'
import { USAGE_RANGES, botBars, creditLine, dayColumns, modelBars, resetLabel, subscriptionTitle, usageHeadline, usageKept, usageNote, keepUsage, usagePath, type Subscription, type Usage, type UsageBar } from '../lib/usage'

/** The ChatGPT/Codex subscription windows (short + weekly) as "% used" meters with their reset time. Shown only
 *  when the hub has real numbers; otherwise nothing (never a made-up figure). */
function SubscriptionUsage({ sub }: { sub: Subscription }) {
  const windows = (sub.windows ?? []).filter((w) => w.usedPercent != null)
  if (!sub.available || !windows.length) return null
  return (
    <div className="usage-sub">
      <h3 className="usage-h">{subscriptionTitle(sub)}</h3>
      <div className="usage-bars">
        {windows.map((w) => {
          const pct = Math.max(0, Math.min(100, Math.round(w.usedPercent!)))
          const reset = resetLabel(w.resetAt)
          return (
            <div key={w.label} className="usage-bar">
              <div className="usage-bar-head">
                <span className="usage-bar-label">{w.label}</span>
                <span className="usage-bar-value">{pct}% used</span>
              </div>
              <div className="usage-track"><div className="usage-fill" style={{ width: `${Math.max(2, pct)}%` }} /></div>
              {reset ? <div className="usage-bar-detail">{reset}</div> : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function BarList({ bars }: { bars: UsageBar[] }) {
  const top = Math.max(...bars.map((b) => b.value), 0) || 1
  return (
    <div className="usage-bars">
      {bars.map((b) => (
        <div key={b.key} className="usage-bar">
          <div className="usage-bar-head">
            <span className="usage-bar-label">{b.label}</span>
            <span className="usage-bar-value">{b.display}</span>
          </div>
          <div className="usage-track"><div className="usage-fill" style={{ width: `${Math.max(2, (b.value / top) * 100)}%` }} /></div>
          <div className="usage-bar-detail">{b.detail}</div>
        </div>
      ))}
    </div>
  )
}

export function UsageSettings() {
  const [days, setDays] = useState<number>(30)
  const [usage, setUsage] = useState<Usage | null>(() => usageKept(30))
  const [error, setError] = useState('')
  // The range you pick shows at once from what was kept; the PC's answer replaces it when it comes in.
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    let gone = false
    setError('')
    const kept = usageKept(days)
    if (kept) setUsage(kept)
    setWaiting(!kept)
    hub.rest<Usage>(usagePath(days)).then((u) => {
      keepUsage(days, u)
      if (!gone) { setUsage(u); setWaiting(false) }
    }, (e: Error) => { if (!gone) { setError(e.message); setWaiting(false) } })
    return () => { gone = true }
  }, [days])
  // The other ranges are read once the first is in, so switching between them doesn't wait.
  const ready = Boolean(usage)
  useEffect(() => {
    if (!ready) return
    for (const d of USAGE_RANGES) {
      if (!usageKept(d)) hub.rest<Usage>(usagePath(d)).then((u) => keepUsage(d, u), () => undefined)
    }
  }, [ready])
  const columns = usage ? dayColumns(usage) : []
  const top = Math.max(...columns.map((c) => c.value), 0) || 1
  const credit = usage ? creditLine(usage.openrouter) : ''
  return (
    <div className="usage">
      <div className="usage-ranges" role="tablist">
        {USAGE_RANGES.map((d) => (
          <button key={d} role="tab" aria-selected={d === days} className={`pill-btn sm${d === days ? ' on' : ''}`} onClick={() => setDays(d)}>
            {d} days
          </button>
        ))}
        {waiting && usage ? <span className="usage-reading">Updating…</span> : null}
      </div>
      {error && !usage ? <p className="page-note">{error}</p> : !usage ? <p className="page-note">Adding up…</p> : <>
        <div className="usage-headline">{usageHeadline(usage)}</div>
        {credit ? <div className="usage-note">{credit}</div> : null}
        {usage.subscription ? <SubscriptionUsage sub={usage.subscription} /> : null}
        {(usage.subscriptions ?? []).map((sub) => <SubscriptionUsage key={sub.provider} sub={sub} />)}
        <h3 className="usage-h">By day</h3>
        <div className="usage-days" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
          {columns.map((c, i) => (
            <div key={i} className="usage-day" title={`${c.label}: ${c.display}`}>
              <div className="usage-col"><div className="usage-col-fill" style={{ height: `${c.value ? Math.max(3, (c.value / top) * 100) : 0}%` }} /></div>
              {(i === 0 || i === columns.length - 1 || i === Math.floor(columns.length / 2)) && <span className="usage-day-label">{c.label}</span>}
            </div>
          ))}
        </div>
        {usage.models.length ? <>
          <h3 className="usage-h">By model</h3>
          <BarList bars={modelBars(usage)} />
          <h3 className="usage-h">By bot</h3>
          <BarList bars={botBars(usage)} />
        </> : <p className="usage-note">No chats in this time yet.</p>}
        <p className="usage-note">{usageNote(usage, `this ${computerWord()}`)}</p>
      </>}
    </div>
  )
}
