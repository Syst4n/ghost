/**
 * The animated working states (KHA-120): a small motion for each kind of work, so a glance says what the bot is
 * doing without reading. Owner, 18 Dec 2026: focus on the animations, not the words. All motion is CSS
 * (styles/work.css), tinted with the chat's --accent, and stops under reduce motion.
 */
import type { ReactNode } from 'react'
import { MODE_WORD, type WorkMode } from '../lib/workMode'

const SHAPES: Record<WorkMode, ReactNode> = {
  // A soft orb that breathes, with a halo that swells and fades.
  thinking: <><i className="wg-halo" /><i className="wg-orb" /></>,
  // A tiny globe: a ring with a meridian turning inside it.
  browsing: <><i className="wg-ring" /><i className="wg-meridian" /><i className="wg-equator" /></>,
  // Two bots, a spark passing back and forth between them.
  asking: <><i className="wg-node a" /><i className="wg-node b" /><i className="wg-spark" /></>,
  // Three dots rising in turn.
  typing: <><i className="wg-dot" /><i className="wg-dot" /><i className="wg-dot" /></>,
  // A short arc going round.
  working: <i className="wg-arc" />,
}

/** Just the motion, for small places (bot list rows, thread rows). */
export function WorkGlyph({ mode, className = '' }: { mode: WorkMode; className?: string }) {
  return <span key={mode} className={`work-glyph wg-${mode} ${className}`} aria-hidden="true">{SHAPES[mode]}</span>
}

/** The motion with its one short word (or a rare longer note, such as a long chat being summarized). */
export function WorkIndicator({ mode, note }: { mode: WorkMode; note?: string }) {
  return (
    <span className="work-indicator" role="status" aria-label={note || MODE_WORD[mode]}>
      <WorkGlyph mode={mode} />
      <span key={mode} className="work-word" aria-hidden="true">{note || MODE_WORD[mode]}</span>
    </span>
  )
}
