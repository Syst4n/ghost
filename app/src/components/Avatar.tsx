import { hub } from '../lib/hub'
import type { Bot } from '../types'
import { PATHS, TILT, isLight, botTint, bubbleFor, eyeColor, SHAPES, COLORS } from '../lib/avatarShapes'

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
  return (
    <svg className="avatar look-body" width={size} height={size} viewBox="0 0 100 100" aria-hidden>
      <g transform={tilt ? `rotate(${tilt} 50 50)` : undefined}>
        <path d={d} fill={bot.color} />
        {/* Bigger eyes (Owner, 29 Nov 2026). */}
        <g className="look-eyes" fill={eye}>
          <rect x="33" y="41" width="11" height="23" rx="5" transform="rotate(-9 39 52)" />
          <rect x="54" y="41" width="11" height="23" rx="5" transform="rotate(-9 60 52)" />
        </g>
      </g>
    </svg>
  )
}

/** The avatar inside `el` follows the pointer: eyes look at it, the body leans toward it (desktop). */
export function lookAt(el: HTMLElement, event: { clientX: number; clientY: number }, reach = 160) {
  const target = el.querySelector('.look-body') ?? el
  const r = target.getBoundingClientRect()
  const dx = (event.clientX - (r.left + r.width / 2)) / reach
  const dy = (event.clientY - (r.top + r.height / 2)) / reach
  const clamp = (v: number) => Math.max(-1, Math.min(1, v))
  el.style.setProperty('--lx', clamp(dx).toFixed(3))
  el.style.setProperty('--ly', clamp(dy).toFixed(3))
}

export function lookAway(el: HTMLElement) {
  el.style.removeProperty('--lx')
  el.style.removeProperty('--ly')
}

/** The mascot as standalone SVG markup (for rendering a PNG, e.g. Windows notification pictures). */
export function avatarSvg(bot: Pick<Bot, 'color' | 'shape'>, size = 96): string {
  const d = PATHS[bot.shape] ?? PATHS.pebble
  const eye = eyeColor(bot.color)
  const tilt = TILT[bot.shape] ?? 0
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">` +
    `<rect width="100" height="100" fill="#1f1f1f"/><g transform="translate(14 14) scale(.72)${tilt ? ` rotate(${tilt} 50 50)` : ''}">` +
    `<path d="${d}" fill="${bot.color}"/><g fill="${eye}"><rect x="35" y="43" width="8" height="19" rx="4" transform="rotate(-9 39 52)"/>` +
    `<rect x="56" y="43" width="8" height="19" rx="4" transform="rotate(-9 60 52)"/></g></g></svg>`
}

/**
 * Chat accent for a bot: its color, or for a photo the photo's main color. The user's bubbles take it.
 * A photo with no clear color keeps the neutral grey.
 */
export function accentVars(bot: Pick<Bot, 'color' | 'avatar' | 'avatarColor' | 'chatAccent'>): Record<string, string> {
  const tint = botTint(bot)
  if (!tint) return { '--accent': '#8a8a8a', '--accent-bubble': '#303030', '--voice-bg': '#f5f5f5', '--voice-fg': '#121212' }
  const light = isLight(tint)
  return {
    '--accent': tint,
    '--accent-bubble': bubbleFor(tint),
    '--voice-bg': light ? '#f5f5f5' : `color-mix(in srgb, ${tint} 84%, #000)`,
    '--voice-fg': light ? '#121212' : '#f5f5f5',
  }
}

// Every bot avatar on screen looks at the mouse, but only while it is near (Owner, 29 Nov 2026: not across the
// whole app). Beyond this reach the eyes rest facing forward.
const LOOK_NEAR = 190
const LOOK_SEL = '.look-body'

/** Every bot avatar on screen (chat, sidebar, panel, menus) looks at the mouse pointer when it is close by. */
export function followPointerInChat(): () => void {
  let frame = 0
  let last: PointerEvent | null = null
  const run = () => {
    frame = 0
    if (!last) return
    const nodes = document.querySelectorAll<HTMLElement>(LOOK_SEL)
    const clamp = (v: number) => Math.max(-1, Math.min(1, v))
    let n = 0
    for (const body of nodes) {
      if (n > 60) break
      const r = body.getBoundingClientRect()
      if (!r.width || r.bottom < 0 || r.top > innerHeight) continue
      n++
      const holder = body.parentElement
      if (!holder) continue
      const dx = last.clientX - (r.left + r.width / 2)
      const dy = last.clientY - (r.top + r.height / 2)
      // Only follow while the cursor is within ~190 px of the avatar; otherwise rest facing forward.
      if (Math.hypot(dx, dy) > LOOK_NEAR + r.width / 2) {
        holder.style.setProperty('--lx', '0')
        holder.style.setProperty('--ly', '0')
        continue
      }
      holder.style.setProperty('--lx', clamp(dx / LOOK_NEAR).toFixed(3))
      holder.style.setProperty('--ly', clamp(dy / LOOK_NEAR).toFixed(3))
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
