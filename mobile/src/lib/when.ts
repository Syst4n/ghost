/** A short "when" label, as Messages shows it: a time today, then Yesterday, a weekday, or a date. */
export function shortWhen(timestamp: number): string {
  const date = new Date(timestamp * 1000)
  const now = new Date()
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  if (timestamp * 1000 >= Date.now() - 6 * 86400000) return date.toLocaleDateString([], { weekday: 'long' })
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}
