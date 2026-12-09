/** Re-render when the day changes, so "Today 12:49" becomes "Yesterday 12:49" after midnight and the Bots list
 *  stops showing yesterday's time as if it were today (KHA-62). Also checks when the app comes back to the front,
 *  since timers sleep in the background. */
import { useEffect, useState } from 'react'
import { AppState } from 'react-native'

const today = () => new Date().toDateString()

export function useDayTick(): string {
  const [day, setDay] = useState(today)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const check = () => setDay((d) => (d === today() ? d : today()))
    const arm = () => {
      const next = new Date()
      next.setHours(24, 0, 1, 0)
      timer = setTimeout(() => { check(); arm() }, next.getTime() - Date.now())
    }
    arm()
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') check() })
    return () => { clearTimeout(timer); sub.remove() }
  }, [])
  return day
}
