/**
 * The Ghost Bot mascot shapes, shared by the web/PC app (components/Avatar.tsx) and the iPhone app
 * (mobile/). Plain data and math only: no DOM, no React.
 */
/** Original mascots drawn for Ghost Bot: a soft colored blob with two eyes. Static, like a
 *  profile picture. Every silhouette keeps the middle band clear so the eyes sit on solid color. */
export const PATHS: Record<string, string> = {
  pebble: 'M30 10C52 3 79 8 89 29c8 18 5 41-9 55-16 14-46 13-62-1C3 68 6 23 30 10Z',
  bean: 'M25 15C45 2 80 8 90 32c7 19-1 30-5 42-6 18-33 24-53 16C10 80 5 33 25 15Z',
  disc: 'M50 7c24 0 43 18 43 42 0 25-19 44-43 44S7 74 7 49C7 25 26 7 50 7Z',
  block: 'M30 8h40c13 0 22 9 22 22v40c0 13-9 22-22 22H30C17 92 8 83 8 70V30C8 17 17 8 30 8Z',
  pick: 'M22 12h56c9 0 15 8 12 17L72 80c-3 8-10 13-22 13s-19-5-22-13L10 29c-3-9 3-17 12-17Z',
  drop: 'M50 5c5 0 8 3 11 7 14 19 28 34 28 52 0 18-17 30-39 30S11 82 11 64c0-18 14-33 28-52 3-4 6-7 11-7Z',
  cloud: 'M28 84C15 84 6 74 6 62c0-10 6-18 15-21 3-15 15-26 30-26 14 0 26 9 29 23 9 3 14 12 14 22 0 13-9 24-23 24H28Z',
  gem: 'M33 9h34c5 0 9 2 12 6l13 18c4 6 4 13-1 18L61 87c-6 7-16 7-22 0L9 51c-5-5-5-12-1-18l13-18c3-4 7-6 12-6Z',
  leaf: 'M10 58C10 30 32 9 74 9c11 0 17 6 17 17 0 42-21 66-49 66-18 0-32-14-32-34Z',
  hood: 'M50 7c23 0 41 18 41 41v36c0 7-8 11-13 6l-5-4-7 6c-3 3-8 3-11 0l-5-5-5 5c-3 3-8 3-11 0l-7-6-5 4c-5 5-13 1-13-6V48C9 25 27 7 50 7Z',
  shield: 'M50 6c14 8 26 11 36 12 4 0 7 4 7 8v24c0 23-17 37-43 44C24 87 7 73 7 50V26c0-4 3-8 7-8 10-1 22-4 36-12Z',
  crown: 'M9 30c0-6 7-9 12-5l11 9 11-17c3-5 11-5 14 0l11 17 11-9c5-4 12-1 12 5v42c0 11-9 20-20 20H29C18 92 9 83 9 72V30Z',
  flame: 'M53 5c3 15 20 23 30 40 13 23-1 49-33 49S5 72 15 49c4-9 10-11 13-20 5 3 7 8 9 12 5-12 5-25 16-36Z',
  spark: 'M50 5c6 0 9 4 11 10 3 12 12 21 24 24 6 2 10 5 10 11s-4 9-10 11c-12 3-21 12-24 24-2 6-5 10-11 10s-9-4-11-10c-3-12-12-21-24-24C9 59 5 56 5 50s4-9 10-11c12-3 21-12 24-24 2-6 5-10 11-10Z',
}
/** A slight lean gives the rounder shapes some character. */
export const TILT: Record<string, number> = { pebble: -10, bean: 8, block: -8, pick: 6, drop: 0, leaf: 0 }

/** A near-white bot color: on a light background it is drawn black (with white eyes) so it doesn't vanish. */
export function isPale(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return false
  const n = parseInt(m[1]!, 16)
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 225
}

export function isLight(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return false
  const n = parseInt(m[1]!, 16)
  const l = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
  return l > 170
}

/**
 * The color that stands for a bot: its shape color, or for a photo the photo's main color (the hub finds it).
 * A photo with no clear color (mostly grey or dark) falls back to the bot's own color.
 */
/** Chat accents Owner can pick for a chat (Settings of the bot). "Auto" (null) follows the avatar. */
export const CHAT_ACCENTS = ['#7a4a2b', '#2f7cf6', '#30a46c', '#8e4ec6', '#e5484d', '#f76b15', '#d6409f', '#12a594', '#8a8a8a']

export function botTint(bot: { color: string; avatar: string | null; avatarColor?: string | null; chatAccent?: string | null }): string | null {
  // A chat accent Owner picked wins; Auto (none picked) follows the avatar as before (2026-11-21).
  const c = bot.chatAccent || (bot.avatar && bot.avatarColor) || bot.color
  return c && /^#[0-9a-f]{6}$/i.test(c) ? c : null
}

/** Mix a #rrggbb color toward black, keeping `keep` of it (CSS color-mix(in srgb, c keep%, #000)). */
export function darkenHex(hex: string, keep: number): string {
  const n = parseInt(hex.slice(1), 16)
  const c = (v: number) => Math.round(v * keep).toString(16).padStart(2, '0')
  return `#${c(n >> 16)}${c((n >> 8) & 255)}${c(n & 255)}`
}

/**
 * The user's bubble color in a bot's chat: the bot's tint, darkened so white text reads on it. Light colors
 * are darkened more; greys and no tint give the plain grey bubble.
 */
export function bubbleFor(tint: string | null): string {
  if (!tint) return '#303030'
  const n = parseInt(tint.slice(1), 16)
  const ch = [n >> 16, (n >> 8) & 255, n & 255]
  const max = Math.max(...ch)
  if (!max || (max - Math.min(...ch)) / max < 0.18) return '#303030'
  return darkenHex(tint, isLight(tint) ? 0.6 : 0.84)
}

export const SHAPES = Object.keys(PATHS)

/** Bot colours. The first eleven are the originals (saved bots keep theirs); Owner asked for more, aqua included
 *  (8 Dec 2026): aqua, sky, mint, lime, yellow, coral, rose, indigo, navy, olive and graphite. */
export const COLORS = ['#905AFB', '#1884FC', '#FC2C3E', '#E8A33D', '#35C28B', '#F4F1EA', '#9AA3AD', '#6C5CE0', '#A16B39', '#FF6FB1', '#2BC4D6',
  '#3FE8D8', '#5AC8FA', '#7DDBA3', '#A4D65E', '#F7CF46', '#FF7F5C', '#E5466B', '#4B5FD6', '#2F4C8F', '#8A8F3C', '#4A4A4E']

/** Eye color that reads on the given body color. */
/** Owner, 2026-11-16: black eyes on every bot. */
export const eyeColor = (_hex?: string) => '#121212'
