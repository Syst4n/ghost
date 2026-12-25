/** Colors and sizes for the iPhone app. Values match app/src/styles/tokens.css so both apps read as one product. */
import { createContext, useContext } from 'react'
import type { ColorScheme } from '@shared/lib/appearance'
import { botTint, bubbleFor, isDark, isLight, isPale } from '@shared/lib/avatarShapes'

export const darkColors = {
  scheme: 'dark' as ColorScheme,
  // Absolute black behind everything, grouped cards in #212121 on top (Owner, 8 Dec 2026, ChatGPT's iPhone Settings
  // as the reference). Six-digit hex only: several screens add an alpha suffix (colors.bg + 'cc').
  bg: '#000000',
  bgDeep: '#000000',
  surface: '#1c1c1c',
  surface2: '#262626',
  bubbleTop: '#1f1f1f',
  bubbleBottom: '#191919',
  bubbleBorder: '#262626',
  line: '#1a1a1a',
  lineStrong: '#2b2b2b',
  text: '#f5f5f5',
  text2: '#a6a6a6',
  text3: '#939393',
  text4: '#707070',
  code: '#acacac',
  danger: '#ff5c63',
  success: '#3ecf8e',
  warn: '#f5a524',
  onPrimary: '#121212',
  sheet: '#000000',
  group: '#212121',
  groupLine: '#323232',
  control: '#2c2c2e',
  controlStrong: '#3a3a3c',
  glass: 'rgba(33,33,33,0.94)',
  glassLine: 'rgba(255,255,255,0.14)',
  pressed: 'rgba(255,255,255,0.10)',
  subtle: 'rgba(255,255,255,0.06)',
  /** Round buttons in the recording bar (solid, so colours can blend into it). */
  subtleSolid: '#3a3a3d',
  dangerSoft: '#5a1a1d',
  dangerText: '#f26d6d',
  /** The cloud behind "Release to send" (HoldHint). */
  hintCloud: '#0a0a0b',
  selected: 'rgba(255,255,255,0.22)',
  link: '#7fb2ff',
  email: '#4da3ff',
  actionBlue: '#0a84ff',
  onMedia: '#ffffff',
  mediaMuted: '#a6a6a6',
  codeBg: '#121212',
  composerIcon: '#dedee2',
  /** The section titles above grouped cards ("Connections", "Composer"). */
  label: '#a1a1a1',
}

export type Palette = typeof darkColors
export const lightColors: Palette = {
  scheme: 'light',
  bg: '#ffffff',
  bgDeep: '#f5f5f5',
  surface: '#f4f4f4',
  surface2: '#e9e9e9',
  bubbleTop: '#f0f0f0',
  bubbleBottom: '#f0f0f0',
  // No outlines in light mode, same as the web: the border is the bubble's own grey.
  bubbleBorder: '#f0f0f0',
  line: '#ededed',
  lineStrong: '#ededed',
  text: '#161616',
  text2: '#454545',
  text3: '#505050',
  text4: '#595959',
  code: '#393939',
  danger: '#ac1b2a',
  success: '#13683f',
  warn: '#784900',
  onPrimary: '#ffffff',
  // Light sheets: iOS grouped grey with white cards, the same layout as the dark ones.
  sheet: '#f2f2f4',
  group: '#ffffff',
  groupLine: '#e3e3e6',
  control: '#e2e2e2',
  controlStrong: '#d2d2d2',
  glass: 'rgba(252,252,252,0.96)',
  glassLine: 'rgba(0,0,0,0.07)',
  pressed: 'rgba(0,0,0,0.10)',
  subtle: 'rgba(0,0,0,0.06)',
  subtleSolid: '#e4e4e8',
  dangerSoft: '#f7d3d6',
  dangerText: '#d23a3a',
  hintCloud: '#f4f4f6',
  selected: 'rgba(0,0,0,0.20)',
  link: '#174f91',
  email: '#175c9e',
  actionBlue: '#135db4',
  onMedia: '#ffffff',
  mediaMuted: '#dadada',
  codeBg: '#f0f0f0',
  composerIcon: '#363636',
  label: '#5c5c60',
}

export const PaletteContext = createContext(darkColors)
export const useColors = () => useContext(PaletteContext)

/** Build one immutable sheet per palette, shared by every instance of the component. */
export function themedStyles<T>(create: (colors: Palette) => T) {
  const styles = { dark: create(darkColors), light: create(lightColors) }
  return function useStyles() { return styles[useColors().scheme] }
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
export function accentFor(colors: Palette, bot?: { color: string; avatar: string | null; avatarColor?: string | null; chatAccent?: string | null }) {
  // link: the bot's color lifted toward white so it reads on a dark bubble.
  const tint = bot ? botTint(bot) : null
  if (colors.scheme === 'light') {
    const accent = tint ?? '#8a8a8a'
    // The bot's own color at full strength, same as the web (Owner, 4 Dec 2026: black bot, black bubbles).
    if (!tint) return { accent, bubble: '#dedede', onBubble: colors.text, link: darken(accent, 0.42) }
    if (isPale(tint)) return { accent, bubble: '#161616', onBubble: '#ffffff', link: '#9cc3ff' }  // drawn black in light mode
    const pale = isLight(tint)
    // White only on a really dark bubble; on every other color the dark text reads better.
    return { accent, bubble: tint, onBubble: isDark(tint) ? '#ffffff' : colors.text, link: pale ? darken(tint, 0.42) : lighten(tint, 0.7) }
  }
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
export const composerFill = (accent: string) => mix(accent, 0.39, '#29292c')
