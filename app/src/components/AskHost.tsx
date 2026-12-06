import { useState } from 'react'
import { AnimatePresence } from 'motion/react'
import { answer, useAsk } from '../lib/ask'
import { Dialog } from './NewBotDialog'

/** Shows the question asked with ask() (lib/ask.ts). Mounted once in App. */
export function AskHost() {
  const current = useAsk((s) => s.current)
  const [typed, setTyped] = useState('')
  const ready = !current?.typed || typed.trim() === current.typed
  const close = (yes: boolean) => { setTyped(''); answer(yes) }
  return (
    <AnimatePresence>{current && (
      <Dialog key="ask" title="Are you sure?" onClose={() => close(false)}>
        <p className="ask-message">{current.message}</p>
        {current.typed && (
          <input className="field" autoFocus value={typed} placeholder={current.typed} aria-label={`Type ${current.typed} to confirm`}
            onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && ready) close(true) }} />
        )}
        <div className="dialog-foot">
          <button className="pill-btn" autoFocus={!current.typed} onClick={() => close(false)}>Cancel</button>
          <button className={`pill-btn primary${current.danger ? ' danger' : ''}`} disabled={!ready} onClick={() => close(true)}>{current.confirm}</button>
        </div>
      </Dialog>
    )}</AnimatePresence>
  )
}
