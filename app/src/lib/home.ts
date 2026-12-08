import type { Bot } from '../types'

/** The bot picked in Settings > General > Opens first (Owner, 8 Dec 2026), while it's still there and shown. */
export function pickedHomeBot(bots: Bot[]) {
  return bots.find((bot) => bot.home && !bot.hidden)
}

/** The picked bot, else the same convention as the bot picker. Hidden profiles stay out of Home. */
export function homeBot(bots: Bot[]) {
  const visible = bots.filter((bot) => !bot.hidden)
  return pickedHomeBot(visible) ?? visible.find((bot) => bot.featured) ?? visible.find((bot) => bot.profile === 'default') ?? visible[0]
}

/**
 * Home's greeting: a different one each time the app opens (Owner, 8 Dec 2026), fitting the time of day and,
 * now and then, the day of the week. `{n}` is the owner's first name; without a name it reads without it.
 * `pick` (0 to 1) chooses the line, so a visit keeps one greeting while it lasts.
 */
const BY_PERIOD = {
  morning: ['Good morning, {n}', 'Morning, {n}', 'Rise and shine, {n}', 'Coffee first, {n}?', 'A fresh start, {n}'],
  afternoon: ['Good afternoon, {n}', 'Afternoon, {n}', 'How’s the day going, {n}?', 'Hope the day’s going well, {n}'],
  evening: ['Good evening, {n}', 'Evening, {n}', 'How was your day, {n}?', 'Winding down, {n}?'],
  night: ['Up late, {n}?', 'Still up, {n}?', 'Late night, {n}?', 'Burning the midnight oil, {n}?'],
}
const ANY_TIME = ['Hey {n}', 'Welcome back, {n}', 'What’s on your mind, {n}?', 'Ready when you are, {n}', 'Good to see you, {n}']
const BY_DAY: Record<number, string[]> = {
  0: ['Happy Sunday, {n}'],
  1: ['New week, {n}', 'Happy Monday, {n}'],
  5: ['Happy Friday, {n}'],
  6: ['Happy Saturday, {n}', 'Enjoy the weekend, {n}'],
}

export function greetingPeriod(hour: number) {
  return hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : hour >= 17 && hour < 22 ? 'evening' : 'night'
}

export function homeGreeting(name: string, at: Date = new Date(), pick = Math.random()) {
  const first = name.trim().split(/\s+/)[0] ?? ''
  const period = greetingPeriod(at.getHours())
  // Mostly the time of day; the day-of-week and any-time lines mix in. The late-night lines only show at night.
  const lines = [...BY_PERIOD[period], ...BY_PERIOD[period], ...(period === 'night' ? [] : ANY_TIME), ...(period === 'night' ? [] : BY_DAY[at.getDay()] ?? [])]
  const line = lines[Math.min(lines.length - 1, Math.floor(Math.max(0, pick) * lines.length))]!
  return first ? line.replace('{n}', first) : line.replace(/,? \{n\}/, '')
}

/** Undated live events belong to the turn before them. Until there's a new dated row,
 *  a restored transcript (including its undated tail) stays behind the history button. */
export function visitRows<T extends { ts?: number }>(rows: T[], since: number | null) {
  if (since === null) return rows
  const first = rows.findIndex((row) => row.ts !== undefined && row.ts >= since)
  return first < 0 ? [] : rows.slice(first)
}
