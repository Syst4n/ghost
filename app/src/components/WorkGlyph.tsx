/**
 * The animated working states (KHA-120): the bot itself acts out what it is doing. Owner, 18 Dec 2026: "focus on
 * the animations, not the words", then picked from three previews: the alive bot (eyes and body move), with an
 * orbiting light while it browses, plus asking you, waiting (an hourglass), stuck, done and hello. All motion is CSS (styles/work.css) and stops
 * under reduce motion.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Bot } from '../types'
import { Avatar } from './Avatar'
import { AFTERGLOW_MS, MODE_WORD, afterglow, type WorkMode } from '../lib/workMode'

const DOTS = <span className="fx fx-dots"><i /><i /><i /></span>

/** What appears around the bot in each state (thought bubbles, an orbit, a teammate, a question mark, dots). */
const FX: Record<WorkMode, ReactNode> = {
  thinking: <><span className="fx fx-bub one" /><span className="fx fx-bub two" /></>,
  browsing: <span className="fx fx-orbit" />,
  asking: <><span className="fx fx-spark" /><span className="fx fx-mate"><i /><i /></span></>,
  question: <span className="fx fx-ask">?</span>,
  waiting: <span className="fx fx-glass" />,
  typing: DOTS,
  working: <span className="fx fx-orbit slow" />,
  stuck: <span className="fx fx-bang">!</span>,
  done: <span className="fx fx-burst"><i /><i /><i /><i /><i /></span>,
  hello: null,
}

/**
 * The mode to show: workMode's, plus a moment of done when a turn ends, and of hello when `hello` is set as the
 * avatar first appears (the chat's title, keyed by chat, so it says hello each time a chat opens).
 */
export function useShownMode(now: WorkMode | null, hello = false): WorkMode | null {
  const prev = useRef<WorkMode | null>(now)
  const [glow, setGlow] = useState<WorkMode | null>(() => (afterglow(null, now, hello) === 'hello' ? 'hello' : null))
  useEffect(() => {
    const next = afterglow(prev.current, now, false)
    prev.current = now
    if (now) setGlow(null)
    else if (next === 'done') setGlow('done')
  }, [now])
  useEffect(() => {
    if (!glow) return
    const t = setTimeout(() => setGlow(null), AFTERGLOW_MS)
    return () => clearTimeout(t)
  }, [glow])
  return now ?? glow
}

type AvatarBot = Pick<Bot, 'color' | 'shape' | 'avatar' | 'name'>

/** A bot's avatar that acts out its working state; a still avatar when `mode` is null. */
export function AnimatedAvatar({ bot, size, mode, rest }: { bot: AvatarBot; size: number; mode: WorkMode | null; rest?: boolean }) {
  const style = { width: size, height: size, '--s': String(size / 96) } as CSSProperties
  return (
    <span className={`bot-anim${mode ? ` m-${mode}` : ''}`} style={style}>
      <Avatar bot={bot} size={size} rest={rest} />
      {mode && FX[mode] && <span key={mode} className="fx-layer" aria-hidden="true">{FX[mode]}</span>}
    </span>
  )
}

/** The status row under a working bot's messages: the bot, small, acting it out, and one short word. */
export function WorkIndicator({ bot, mode, note }: { bot?: AvatarBot; mode: WorkMode; note?: string }) {
  return (
    <span className="work-indicator" role="status" aria-label={note || MODE_WORD[mode]}>
      {bot && <AnimatedAvatar bot={bot} size={26} mode={mode} rest />}
      <span key={mode} className="work-word" aria-hidden="true">{note || MODE_WORD[mode]}</span>
    </span>
  )
}
