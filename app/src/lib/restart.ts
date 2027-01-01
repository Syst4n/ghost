/** Settings > This PC: restart the hub or the bots' engine without cutting a reply off (hub/groove_hub/live_changes.py). Shared with the iPhone. */
export type RestartWhat = 'hub' | 'bots'
export interface RestartStatus { what?: RestartWhat; state?: 'waiting' | 'restarting' | 'done' | 'failed'; message?: string; started?: number; waitsFor?: string }

export const RESTARTS: { what: RestartWhat; title: string; hint: string }[] = [
  { what: 'hub', title: 'Restart the hub', hint: 'For new Ghost Bot code. The apps reconnect by themselves after a few seconds.' },
  { what: 'bots', title: "Restart the bots' engine", hint: 'For new tools and plugins. Chats and memory stay as they are.' },
]

export const restartBusy = (s: RestartStatus | null | undefined) => s?.state === 'waiting' || s?.state === 'restarting'

/** The hub came back with another start time: the restart is over, whatever the old hub said last. */
export function afterReconnect(before: RestartStatus | null, now: RestartStatus): RestartStatus {
  if (before?.what === 'hub' && before.state === 'restarting' && before.started && now.started && now.started !== before.started) {
    return { ...now, what: 'hub', state: 'done', message: 'Restarted.' }
  }
  return now
}
