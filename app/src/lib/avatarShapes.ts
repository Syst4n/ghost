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
  // Twelve more (Owner, 1 Jan 2027).
  egg: 'M50 6c22 0 38 30 38 52 0 21-16 36-38 36S12 79 12 58C12 36 28 6 50 6Z',
  cat: 'M16 12c1-6 7-8 11-4l14 12c6-1 12-1 18 0L73 8c4-4 10-2 11 4l6 34c2 26-14 46-40 46S8 72 10 46Z',
  bear: 'M22 8c8 0 14 4 17 10 7-2 15-2 22 0 3-6 9-10 17-10 10 0 17 8 17 17 0 6-3 11-7 14 3 5 4 11 4 16 0 22-18 37-42 37S8 77 8 55c0-5 1-11 4-16-4-3-7-8-7-14C5 16 12 8 22 8Z',
  bunny: 'M30 3c8 0 13 12 14 29h12C57 15 62 3 70 3c9 0 13 14 9 32 8 6 12 15 12 25 0 21-17 34-41 34S9 81 9 60c0-10 4-19 12-25C17 17 21 3 30 3Z',
  imp: 'M14 8c3-3 8-2 10 2 3 6 7 10 12 11 9-3 19-3 28 0 5-1 9-5 12-11 2-4 7-5 10-2 6 7 6 19 0 28 5 6 7 13 7 20 0 22-18 36-43 36S7 78 7 56c0-7 2-14 7-20-6-9-6-21 0-28Z',
  robot: 'M50 3c5 0 8 3 8 8 0 3-1 5-3 6v5h19c11 0 18 8 18 18v36c0 10-7 18-18 18H26C15 94 8 86 8 76V40c0-10 7-18 18-18h19v-5c-2-1-3-3-3-6 0-5 3-8 8-8Z',
  heart: 'M50 24C56 10 67 6 76 8c14 3 20 16 17 30-4 20-22 38-43 54C29 76 11 58 7 38 4 24 10 11 24 8c9-2 20 2 26 16Z',
  star: 'M50 5c5 0 8 4 10 9l7 17 18 1c11 1 14 10 6 17L77 61l5 18c2 10-6 15-14 10L50 79 32 89c-8 5-16 0-14-10l5-18L9 49c-8-7-5-16 6-17l18-1 7-17c2-5 5-9 10-9Z',
  blossom: 'M50 6c9 0 16 6 18 13 8-2 17 2 21 9 5 8 3 17-3 22 6 5 8 14 3 22-4 7-13 11-21 9-2 7-9 13-18 13s-16-6-18-13c-8 2-17-2-21-9-5-8-3-17 3-22-6-5-8-14-3-22 4-7 13-11 21-9 2-7 9-13 18-13Z',
  hex: 'M42 8c5-3 11-3 16 0l26 15c5 3 8 8 8 14v26c0 6-3 11-8 14L58 92c-5 3-11 3-16 0L16 77c-5-3-8-8-8-14V37c0-6 3-11 8-14Z',
  mushroom: 'M50 7c26 0 44 16 44 34 0 10-7 16-17 17h-3l3 24c1 7-4 11-11 11H34c-7 0-12-4-11-11l3-24h-3C13 57 6 51 6 41 6 23 24 7 50 7Z',
  sprout: 'M50 26c-1-6 2-15 10-20 6-3 13-3 18-1 1 8-4 17-16 21 19 4 31 18 31 35 0 20-18 33-43 33S7 81 7 61c0-17 13-31 32-35-6-2-11-7-12-14 8-3 19 2 23 14Z',
}
/**
 * How far the eyes may move toward each side (viewBox units) and stay on the face, with a little colour left
 * around them (Owner, 8 Dec 2026: the eyes should reach far left, right, up and down while following the cursor).
 * Measured from the shapes above by scripts/eye-room.cjs: run it again after adding or changing a shape.
 * The flame's left eye sits against its notch, so it can hardly look left or up.
 */
export const EYE_ROOM: Record<string, { l: number; r: number; u: number; d: number }> = {
  pebble: { l: 10, r: 10, u: 8, d: 8 },
  bean: { l: 10, r: 10, u: 8, d: 8 },
  disc: { l: 10, r: 10, u: 8, d: 8 },
  block: { l: 10, r: 10, u: 8, d: 8 },
  pick: { l: 9.25, r: 7.75, u: 8, d: 7.5 },
  drop: { l: 9, r: 10, u: 7.25, d: 8 },
  cloud: { l: 7.25, r: 10, u: 7.5, d: 8 },
  gem: { l: 9, r: 8.5, u: 8, d: 6.75 },
  leaf: { l: 10, r: 10, u: 8, d: 8 },
  hood: { l: 10, r: 10, u: 8, d: 8 },
  shield: { l: 10, r: 10, u: 8, d: 8 },
  crown: { l: 9.5, r: 7.5, u: 4.5, d: 8 },
  flame: { l: 0.75, r: 10, u: 0.25, d: 8 },
  spark: { l: 4, r: 4.5, u: 7.5, d: 3.5 },
  egg: { l: 10, r: 10, u: 8, d: 8 },
  cat: { l: 10, r: 10, u: 8, d: 8 },
  bear: { l: 10, r: 10, u: 8, d: 8 },
  bunny: { l: 9.5, r: 8, u: 6, d: 8 },
  imp: { l: 10, r: 10, u: 8, d: 8 },
  robot: { l: 10, r: 10, u: 8, d: 8 },
  heart: { l: 8.5, r: 8, u: 8, d: 6.5 },
  star: { l: 9.25, r: 7.75, u: 7.25, d: 7.5 },
  blossom: { l: 10, r: 10, u: 8, d: 8 },
  hex: { l: 10, r: 10, u: 8, d: 8 },
  mushroom: { l: 5.75, r: 5.5, u: 8, d: 7.5 },
  sprout: { l: 10, r: 10, u: 8, d: 8 },
}

/**
 * Where the eyes look, from -1 to 1 on each axis, for a pointer at (x, y) inside the avatar's own card `box`.
 * Each edge of the card is the far end on that side: the pointer at the card's left edge is a full look left,
 * at its top edge a full look up, however close the avatar sits to that edge. A side farther away than `far`
 * pixels reaches its end at `far`. A diagonal is scaled down to length 1, so the eyes move on an ellipse and
 * never past a side's room (EYE_ROOM).
 */
export function gaze(body: { left: number; top: number; width: number; height: number }, box: { left: number; top: number; right: number; bottom: number },
  x: number, y: number, far = 190): { lx: number; ly: number } {
  const cx = body.left + body.width / 2
  const cy = body.top + body.height / 2
  const near = Math.max(8, Math.min(body.width, body.height) / 2)
  const room = (edge: number) => Math.min(far, Math.max(near, edge))
  const clamp = (v: number) => Math.max(-1, Math.min(1, v))
  let lx = clamp((x - cx) / room(x < cx ? cx - box.left : box.right - cx))
  let ly = clamp((y - cy) / room(y < cy ? cy - box.top : box.bottom - cy))
  const len = Math.hypot(lx, ly)
  if (len > 1) { lx /= len; ly /= len }
  return { lx, ly }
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

/** So dark that text on it has to be white. */
export function isDark(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return false
  const n = parseInt(m[1]!, 16)
  return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 90
}

/**
 * The color that stands for a bot: its shape color, or for a photo the photo's main color (the hub finds it).
 * A photo with no clear color (mostly grey or dark) falls back to the bot's own color.
 */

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
