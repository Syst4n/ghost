/** The ChatGPT plan meter at the top of the sidebar: one slim bar per allowance window (Session, Weekly) and the
 *  fullest one's percent, then what paid API models cost in the last 7 days: the same number as Usage and costs'
 *  7 days (8 Dec 2026). Opens Settings > Usage and costs. Hidden when neither is known. */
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
      {meter.percent !== null && (
        <span className="usage-meter-plan">
          <span className="usage-meter-bars" aria-hidden="true">
            {meter.windows.map((w) => (
              <span key={w.label} className={`usage-meter-bar tone-${w.tone}`}><i style={{ width: `${Math.max(w.percent, 4)}%` }} /></span>
            ))}
          </span>
          <span className="usage-meter-num">{meter.percent}%</span>
        </span>
      )}
      {meter.spend && <span className="usage-meter-spend">{meter.spend.display}</span>}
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
