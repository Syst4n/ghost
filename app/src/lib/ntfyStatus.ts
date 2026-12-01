/** The newest iPhone alert the PC sent through ntfy, in words (PC Settings and the iPhone's Phone alerts).
 *  When alerts stop arriving, this shows whether the PC still sends them: if it does, the ntfy app on the phone
 *  is on another topic or its notifications are off. */
export interface LastNtfy { ts: number; title?: string; status: string }

export function ntfyStatusText(last: LastNtfy | null | undefined): string {
  if (!last) return 'No alert sent yet.'
  const when = new Date(last.ts * 1000)
  const today = new Date().toDateString() === when.toDateString()
  const time = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const at = today ? time : `${when.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`
  const code = /^ntfy (\d{3})$/.exec(last.status)?.[1]
  const result = code ? (code.startsWith('2') ? 'sent' : `refused (${code})`)
    : last.status.startsWith('ntfy skipped') ? 'not sent, the chat was open on the phone'
    : last.status.replace(/^ntfy\s*/, '')
  return `Last alert${last.title ? ` from ${last.title}` : ''}: ${at}, ${result}.`
}

/** The topic's ends, to compare with the subscription in the ntfy app at a glance. */
export function topicEnds(topic: string): string {
  return topic.length > 12 ? `${topic.slice(0, 10)}…${topic.slice(-4)}` : topic
}
