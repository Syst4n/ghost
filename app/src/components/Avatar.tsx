import type { CSSProperties } from 'react'
import { hub } from '../lib/hub'
import type { Bot } from '../types'
import { PATHS, TILT, EYE_ROOM, gaze, isLight, isPale, botTint, bubbleFor, eyeColor, SHAPES, COLORS } from '../lib/avatarShapes'

export { isLight, SHAPES, COLORS }

export function Avatar({ bot, size = 44 }: { bot: Pick<Bot, 'color' | 'shape' | 'avatar' | 'name'>; size?: number; rest?: boolean }) {
  // Pointer tracking (see useLookAt) moves the eyes and tilts the body through CSS variables
  // --lx/--ly set on an ancestor, so a hover never re-renders React.
  if (bot.avatar) {
    return <img className="avatar-img look-body" src={hub.media(bot.avatar)} width={size} height={size} alt="" draggable={false} />
  }
  const d = PATHS[bot.shape] ?? PATHS.pebble
  const eye = eyeColor(bot.color)
  const tilt = TILT[bot.shape] ?? 0
  // How far the eyes may move toward each side on this shape (polish.css turns --lx/--ly into a move).
  const room = EYE_ROOM[bot.shape] ?? EYE_ROOM.pebble!
  const eyes = { '--el': String(room.l), '--er': String(room.r), '--eu': String(room.u), '--ed': String(room.d) } as CSSProperties
  return (
    <svg className={`avatar look-body${isPale(bot.color) ? ' pale' : ''}`} width={size} height={size} viewBox="0 0 100 100" style={eyes} aria-hidden>
      {/* anim-body / anim-eyes / anim-lids: the working states move the body and eyes (styles/work.css, KHA-120). */}
      <g className="anim-body">
      <g transform={tilt ? `rotate(${tilt} 50 50)` : undefined}>
        <path className="avatar-shape" d={d} fill={bot.color} />
        {/* Bigger eyes (Owner, 29 Nov 2026). */}
        <g className="look-eyes" fill={eye}>
          <g className="anim-eyes"><g className="anim-lids">
            <rect x="33" y="41" width="11" height="23" rx="5" transform="rotate(-9 39 52)" />
            <rect x="54" y="41" width="11" height="23" rx="5" transform="rotate(-9 60 52)" />
          </g></g>
        </g>
      </g>
      </g>
    </svg>
  )
}

/**
 * The avatar inside `el` follows the pointer: eyes look at it, the body leans toward it (desktop). `el` is the
 * avatar's card: its edges are the far ends of the look (see gaze), up to `reach` pixels away.
 */
export function lookAt(el: HTMLElement, event: { clientX: number; clientY: number }, reach = 160) {
  const target = el.querySelector('.look-body') ?? el
  const { lx, ly } = gaze(target.getBoundingClientRect(), el.getBoundingClientRect(), event.clientX, event.clientY, reach)
  el.style.setProperty('--lx', lx.toFixed(3))
  el.style.setProperty('--ly', ly.toFixed(3))
}

export function lookAway(el: HTMLElement) {
  el.style.removeProperty('--lx')
  el.style.removeProperty('--ly')
}

/** A still pose of the mascot for notifications, which cannot move (KHA-120): done (happy squint and a check) or
 *  stuck (eyes down and a red "!"). */
export type NotifyPose = 'done' | 'stuck'

/** The mascot as standalone SVG markup (for rendering a PNG, e.g. Windows notification pictures). */
export function avatarSvg(bot: Pick<Bot, 'color' | 'shape'>, size = 96, pose?: NotifyPose): string {
  const d = PATHS[bot.shape] ?? PATHS.pebble
  const eye = eyeColor(bot.color)
  const tilt = TILT[bot.shape] ?? 0
  // Squinted eyes for done; eyes down and to the side for stuck.
  const eyes = pose === 'done'
    ? `<g fill="${eye}"><rect x="35" y="49" width="8" height="7" rx="3.5" transform="rotate(-9 39 52)"/><rect x="56" y="49" width="8" height="7" rx="3.5" transform="rotate(-9 60 52)"/></g>`
    : `<g fill="${eye}"${pose === 'stuck' ? ' transform="translate(-3 6)"' : ''}><rect x="35" y="43" width="8" height="19" rx="4" transform="rotate(-9 39 52)"/>` +
      `<rect x="56" y="43" width="8" height="19" rx="4" transform="rotate(-9 60 52)"/></g>`
  const badge = pose === 'done'
    ? '<circle cx="80" cy="22" r="14" fill="#3fbf7f"/><path d="M73 22.5l5 5 9-10" fill="none" stroke="#0d2a1c" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>'
    : pose === 'stuck'
      ? '<circle cx="80" cy="22" r="14" fill="#e0745f"/><rect x="78" y="13" width="4" height="11" rx="2" fill="#1a0f0c"/><circle cx="80" cy="29" r="2.4" fill="#1a0f0c"/>'
      : ''
  const body = `<g transform="translate(14 14) scale(.72)${tilt ? ` rotate(${tilt} 50 50)` : ''}">` +
    `<g${pose === 'stuck' ? ' transform="translate(0 4) rotate(-5 50 70)"' : ''}><path d="${d}" fill="${bot.color}"/>${eyes}</g></g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">` +
    `<rect width="100" height="100" fill="#1f1f1f"/>${body}${badge}</svg>`
}

/**
 * Chat accent for a bot: its color, or for a photo the photo's main color. The user's bubbles take it.
 * A photo with no clear color keeps the neutral grey.
 */
export function accentVars(bot: Pick<Bot, 'color' | 'avatar' | 'avatarColor' | 'chatAccent'>): Record<string, string> {
  const tint = botTint(bot)
  if (!tint) return { '--accent': '#8a8a8a', '--accent-bubble': 'light-dark(#dedede, #303030)', '--voice-bg': '#f5f5f5', '--voice-fg': '#121212' }
  const light = isLight(tint)
  return {
    '--accent': tint,
    // Light mode: your messages in the bot's own color, full strength, as on the phone (Owner, 4 Dec 2026: a black
    // bot's chat showed pale grey bubbles). The text turns dark on a light color, white on a dark one.
    // A near-white bot is drawn black in light mode, so its bubbles are black too.
    '--accent-bubble': `light-dark(${isPale(tint) ? '#161616' : tint}, ${bubbleFor(tint)})`,
    '--on-accent': `light-dark(${light && !isPale(tint) ? '#161616' : '#ffffff'}, #f5f5f5)`,
    '--voice-bg': light ? '#f5f5f5' : `color-mix(in srgb, ${tint} 84%, #000)`,
    '--voice-fg': light ? '#121212' : '#f5f5f5',
  }
}

// A bot avatar looks at the mouse only while the mouse is on that avatar's own card: its sidebar row, its
// message, its panel header (Owner, 4 Dec 2026: not every bot following the mouse across the screen).
// Elsewhere the eyes rest facing forward.
const LOOK_NEAR = 190
const LOOK_SEL = '.look-body'
const CARD_SEL = '.look, .featured-wrap, .msg, .hello, .panel-hero, .phone-hero, .roster-hold-preview, button, a, li, [role="option"], [role="button"]'

/** A bot avatar looks at the mouse pointer while the pointer is over the avatar's own card. */
export function followPointerInChat(): () => void {
  let frame = 0
  let last: PointerEvent | null = null
  const run = () => {
    frame = 0
    if (!last) return
    const nodes = document.querySelectorAll<HTMLElement>(LOOK_SEL)
    const target = last.target instanceof Element ? last.target : null
    for (const body of nodes) {
      const holder = body.parentElement
      if (!holder) continue
      const card = holder.closest(CARD_SEL)
      if (!target || !card || !card.contains(target)) {
        if (holder.style.getPropertyValue('--lx')) {
          holder.style.removeProperty('--lx')
          holder.style.removeProperty('--ly')
        }
        continue
      }
      const r = body.getBoundingClientRect()
      if (!r.width) continue
      // The card's edges are the far ends of the look: far left, right, up and down inside the card.
      const { lx, ly } = gaze(r, card.getBoundingClientRect(), last.clientX, last.clientY, LOOK_NEAR)
      holder.style.setProperty('--lx', lx.toFixed(3))
      holder.style.setProperty('--ly', ly.toFixed(3))
    }
  }
  const move = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return
    last = event
    if (!frame) frame = requestAnimationFrame(run)
  }
  const away = () => {
    last = null
    for (const body of document.querySelectorAll<HTMLElement>(LOOK_SEL)) {
      body.parentElement?.style.removeProperty('--lx')
      body.parentElement?.style.removeProperty('--ly')
    }
  }
  window.addEventListener('pointermove', move, { passive: true })
  document.documentElement.addEventListener('pointerleave', away)
  return () => {
    window.removeEventListener('pointermove', move)
    document.documentElement.removeEventListener('pointerleave', away)
    cancelAnimationFrame(frame)
  }
}
