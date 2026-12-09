/** The usage circle at the top of the sidebar: a ring filled to the fullest ChatGPT allowance window. Hover shows
 *  each window and the API spend of the last 7 days; a click opens Settings > Usage and costs (9 Dec 2026).
 *  Hidden when neither is known. */
import { useEffect, useState } from 'react'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { METER_DAYS, onUsageKept, spendOf, subscriptionPath, usageMeter, USAGE_REFRESH_MS, type Subscription } from '../lib/usage'

export function UsageMeter() {
  const conn = useGroove((s) => s.conn)
  const [subscription, setSubscription] = useState<Subscription>()
  useEffect(() => {
    if (conn !== 'open' && conn !== 'demo') return
    let active = true
    let loading = false
    const refresh = async () => {
      if (loading || document.hidden) return
      loading = true
      const value = await hub.rest<Subscription>(subscriptionPath()).catch(() => undefined)
      if (active) setSubscription(value)
      loading = false
    }
    void refresh()
    const timer = window.setInterval(refresh, USAGE_REFRESH_MS)
    document.addEventListener('visibilitychange', refresh)
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [conn])
  // Usage and costs just got its 7 days: show that very number here too.
  useEffect(() => onUsageKept((days, u) => {
    if (days === METER_DAYS) setSubscription((s) => (s ? { ...s, spend: spendOf(u) } : s))
  }), [])
  const meter = usageMeter(conn === 'open' || conn === 'demo' ? subscription : undefined)
  if (!meter) return null
  return (
    <button className={`usage-meter no-drag tone-${meter.tone}`} aria-label={`Usage and costs. ${meter.label}`}
      onClick={() => useGroove.getState().set({ page: 'settings', settingsStart: 'usage' })}>
      <svg className="usage-meter-ring" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" opacity=".25" strokeWidth="2.4" />
        {!!meter.percent && <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.4"
          pathLength="100" strokeDasharray={`${Math.min(meter.percent, 100)} 100`} transform="rotate(-90 12 12)" strokeLinecap="round" />}
      </svg>
      <span className="usage-meter-pop" aria-hidden="true">
        {meter.percent !== null && <b>{meter.plan}</b>}
        {meter.windows.map((w) => (
          <span key={w.label} className={`usage-meter-row tone-${w.tone}`}>
            <span>{w.label}</span><span className="usage-meter-track"><i style={{ width: `${w.percent}%` }} /></span>
            <span className="usage-meter-pct">{w.percent}%</span>
            {w.reset && <small>{w.reset}</small>}
          </span>
        ))}
        {meter.spend && (
          <span className="usage-meter-spend-pop">
            <b>API spend, last {METER_DAYS} days</b>
            <span className="usage-meter-spend-total">{meter.spend.label.replace(/^.*?: /, '')}</span>
            {meter.spend.top.map((m) => <span key={m.name} className="usage-meter-spend-row"><span>{m.name}</span><span>{m.display}</span></span>)}
          </span>
        )}
      </span>
    </button>
  )
}
