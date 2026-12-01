/** Routine editor (PC and iPhone): quick picks for "when", in the forms Hermes understands. Times are the PC's. */
export const WHEN_PICKS: { label: string; when: string }[] = [
  { label: 'Every morning 7:00', when: '0 7 * * *' },
  { label: 'Every evening 20:00', when: '0 20 * * *' },
  { label: 'Every hour', when: 'every 1h' },
  { label: 'Mondays 9:00', when: '0 9 * * 1' },
]

export const WHEN_HELP = 'Pick one, or type "every 30m", a time like 2026-12-01T09:00 for once, or a cron line like 0 7 * * 1-5.'

export interface RoutineDraft { id?: string; name: string; when: string; prompt: string }
