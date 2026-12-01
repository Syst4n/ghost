/** Colors and sizes for the iPhone app. Values match app/src/styles/tokens.css so both apps read as one product. */
import { botTint, bubbleFor } from '@shared/lib/avatarShapes'

export const colors = {
  bg: '#121212',
  bgDeep: '#0e0e0e',
  surface: '#1f1f1f',
  surface2: '#282828',
  bubbleTop: '#232323',
  bubbleBottom: '#1b1b1b',
  bubbleBorder: '#272727',
  line: '#1c1c1c',
  lineStrong: '#2b2b2b',
  text: '#f5f5f5',
  text2: '#a6a6a6',
  text3: '#939393',
  text4: '#707070',
  code: '#acacac',
  danger: '#ff5c63',
  success: '#3ecf8e',
  warn: '#f5a524',
}

/** Mix a hex color toward black, like CSS color-mix(in srgb, color pct%, #000). */
export function darken(hex: string, keep: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1]!, 16)
  const c = (v: number) => Math.round(v * keep).toString(16).padStart(2, '0')
  return `#${c(n >> 16)}${c((n >> 8) & 255)}${c(n & 255)}`
}

/** Mix a hex color toward white, like CSS color-mix(in srgb, color keep%, #fff). */
export function lighten(hex: string, keep: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1]!, 16)
  const c = (v: number) => Math.round(v * keep + 255 * (1 - keep)).toString(16).padStart(2, '0')
  return `#${c(n >> 16)}${c((n >> 8) & 255)}${c(n & 255)}`
}

/**
 * The user's bubble color in a bot's chat, same rule as accentVars() in the web Avatar: the bot's color, or for
 * a photo the photo's main color (found by the hub). A photo with no clear color keeps the grey.
 */
export function accentFor(bot?: { color: string; avatar: string | null; avatarColor?: string | null; chatAccent?: string | null }) {
  // link: the bot's color lifted toward white so it reads on a dark bubble.
  const tint = bot ? botTint(bot) : null
  if (!tint) return { accent: '#8a8a8a', bubble: '#303030', onBubble: colors.text, link: lighten('#8a8a8a', 0.55) }
  return { accent: tint, bubble: bubbleFor(tint), onBubble: colors.text, link: lighten(tint, 0.55) }
}

/**
 * Figtree for reading text (chat bubbles, the message field, Settings): a round, open sans close to the one
 * Grok Bot uses. Each weight is its own file, so bold text names its weight's family instead of fontWeight alone.
 * Loaded in _layout.tsx before the app draws; until then (or if loading fails) iOS uses the system font.
 */
export const font = {
  mono: 'Menlo',
  text: 'Figtree_400Regular',
  italic: 'Figtree_400Regular_Italic',
  medium: 'Figtree_500Medium',
  semibold: 'Figtree_600SemiBold',
}

/**
 * One size scale for every control, measured from Grok Bot's iPhone screens (3x screenshots ÷ 3):
 * round buttons in headers 44, the bottom dock (apps button, search, close) 48, the message field 50
 * with 36 buttons inside it, 16 from the screen edges and 10 between neighbours.
 */
export const size = {
  button: 44,
  dock: 48,
  field: 50,
  inner: 36,
  pill: 44,
  edge: 16,
  gap: 10,
  /** SF Symbol size for an icon inside a button of the given size. */
  icon: (button: number) => Math.round(button * 0.4),
}

/** Mix a hex color into a base color, like CSS color-mix(in srgb, color keep%, base). */
export function mix(hex: string, keep: number, base: string): string {
  const a = /^#?([0-9a-f]{6})$/i.exec(hex)
  const b = /^#?([0-9a-f]{6})$/i.exec(base)
  if (!a || !b) return hex
  const x = parseInt(a[1]!, 16)
  const y = parseInt(b[1]!, 16)
  const c = (sh: number) => Math.round(((x >> sh) & 255) * keep + ((y >> sh) & 255) * (1 - keep)).toString(16).padStart(2, '0')
  return `#${c(16)}${c(8)}${c(0)}`
}

/** The composer's round buttons, same as the web app on a phone (mobile.css .composer .round-btn). */
export const composerButton = {
  plain: 'rgba(255,255,255,0.07)',
  plainIcon: '#dedee2',
  /** Send, Stop and the recorder's send: the bot's color mixed into dark grey, light icon. */
  solid: (accent: string) => mix(accent, 0.39, '#29292c'),
  solidIcon: '#f4f1ee',
}
