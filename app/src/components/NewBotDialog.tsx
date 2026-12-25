import { useEffect, useMemo, useState } from 'react'
import { motion, useIsPresent, useReducedMotion } from 'motion/react'
import { X } from 'lucide-react'
import { useGroove } from '../lib/store'
import { AUTOMATIC, modelHint, newBotChoices, SAME_AS_STANLY, startModel } from '../lib/vision'
import { BotMaker } from './BotMaker'
import type { MakerCard } from '../lib/botMaker'
import { Avatar, COLORS, SHAPES, lookAt, lookAway } from './Avatar'
import { usePhoneLayout } from '../lib/phoneLayout'
import { usePhoneBackDismiss } from '../lib/phoneBack'
import { usePhoneSheet } from '../lib/phoneSheet'

/** A card over the app. `sheet` rises from the bottom on phones; `floating` is a centered glass card.
 *  Both close with a tap outside or by dragging the card down from anywhere on it. */
export function Dialog({ title, onClose, children, wide, sheet, floating }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; sheet?: boolean; floating?: boolean }) {
  const reduce = useReducedMotion()
  usePhoneBackDismiss(useIsPresent(), onClose)
  const dragSurface = usePhoneSheet(Boolean(sheet || floating), onClose)
  const scroll = Boolean(sheet || floating)
  return (
    <motion.div className={`scrim${sheet ? ' phone-sheet-scrim' : ''}${floating ? ' floating-scrim' : ''}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.16 }} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div ref={dragSurface} className={`dialog${wide ? ' wide' : ''}${sheet ? ' phone-sheet' : ''}${floating ? ' floating-card glass-card' : ''}`} role="dialog" aria-modal="true" aria-label={title}
        initial={sheet ? { y: '100%' } : floating ? { opacity: 0, scale: 0.94, y: 12 } : { opacity: 0, scale: 0.98 }}
        animate={sheet ? { y: 0 } : { opacity: 1, scale: 1, y: 0 }}
        exit={sheet ? { y: '100%' } : floating ? { opacity: 0, scale: 0.96, y: 18 } : { opacity: 0 }}
        transition={reduce ? { duration: 0 } : sheet || floating ? { type: 'spring', stiffness: 380, damping: 36, mass: 0.9 } : { duration: 0.1, ease: [0.2, 0, 0, 1] }}>
        {scroll && <div className="sheet-grabber" aria-hidden="true" />}
        <div className="dialog-head">
          <div className="dialog-title">{title}</div>
          <button className="icon-btn ghost sm" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        {/* A desktop dialog scrolls inside its own body, so the title stays put, the footer sticks to the bottom and the
            scroll bar is the app's thin one inside the rounded card (it was the window's wide bar on its edge). */}
        {scroll ? <div className="sheet-content">{children}</div> : <div className="dialog-body scroll">{children}</div>}
      </motion.div>
    </motion.div>
  )
}

export function NewBotDialog() {
  const sections = useGroove((s) => s.sections)
  const createBot = useGroove((s) => s.createBot)
  const openBot = useGroove((s) => s.openBot)
  const set = useGroove((s) => s.set)
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [description, setDescription] = useState('')
  const [section, setSection] = useState<string>(sections[0] ?? '')
  const [color, setColor] = useState(COLORS[0]!)
  const [shape, setShape] = useState(SHAPES[0]!)
  const [busy, setBusy] = useState(false)
  const providers = useGroove((s) => s.models)
  const bots = useGroove((s) => s.bots)
  const [model, setModel] = useState(AUTOMATIC)
  const choices = useMemo(() => newBotChoices(providers, bots), [providers, bots])
  useEffect(() => { void useGroove.getState().loadModels() }, [])
  const [error, setError] = useState('')
  const phone = usePhoneLayout()
  const [guided, setGuided] = useState(!phone) // phones keep the form; its bot gets a card too
  const reduce = useReducedMotion()
  const close = () => set({ newBotOpen: false })

  const createFromCard = async (card: MakerCard) => {
    const profile = await createBot({ card, color, shape, ...startModel(model) })
    close()
    void openBot(profile)
  }
  const create = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const profile = await createBot({ name: name.trim(), role: role.trim(), description: description.trim(), section: section || null, color, shape, ...startModel(model) })
      close()
      void openBot(profile)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const preview = (
    <div className="newbot-preview look" onPointerMove={(e) => e.pointerType === 'mouse' && lookAt(e.currentTarget, e, 220)}
      onPointerLeave={(e) => lookAway(e.currentTarget)}>
      <motion.div key={shape} initial={reduce ? false : { scale: 0.62, rotate: -9 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 15, mass: 0.7 }}>
        <Avatar bot={{ color, shape, avatar: null, name }} size={phone ? 148 : 72} />
      </motion.div>
      <div className="newbot-name">{name || 'New bot'}</div>
    </div>
  )
  const nameRow = (
    <label className="form-row">
      <span className="label">Name</span>
      <input className="field" aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder={phone ? 'Name your bot' : 'Atlas'} autoFocus={!phone} maxLength={32} onKeyDown={(e) => e.key === 'Enter' && void create()} />
    </label>
  )
  const modelRow = (
    <label className="form-row">
      <span className="label">Model</span>
      <select className="field" aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
        <option value={AUTOMATIC}>Automatic (recommended)</option>
        <option value={SAME_AS_STANLY}>Same as the main bot</option>
        {[...new Set(choices.map((c) => c.group))].map((g) => (
          <optgroup key={g} label={g}>
            {choices.filter((c) => c.group === g).map((c) => (
              <option key={`${c.provider}|${c.model}`} value={`${c.provider}|${c.model}`}>{c.model}{c.vision ? ' · sees photos' : ''}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  )
  const hintText = modelHint(model, choices)
  const hint = hintText && <small className="newbot-hint">{hintText}</small>
  const options = (
    <>
      <label className="form-row">
        <span className="label">Title</span>
        <input className="field" value={role} onChange={(e) => setRole(e.target.value)} placeholder="Tutor" maxLength={60} />
      </label>
      <label className="form-row">
        <span className="label">Job</span>
        <textarea className="field" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this bot is responsible for, in a sentence or two." />
      </label>
      <div className="form-row">
        <span className="label">Group</span>
        <div className="seg">
          {[...sections, ''].map((s) => (
            <button key={s || 'none'} className={`seg-item${section === s ? ' on' : ''}`} onClick={() => setSection(s)}>
              {s || 'None'}
            </button>
          ))}
        </div>
      </div>
    </>
  )
  const shapeRow = (
    <div className="form-row">
      <span className="label">Shape</span>
      <div className="swatches newbot-shapes">
        {SHAPES.map((s) => (
          <button key={s} className={`shape-pick${shape === s ? ' on' : ''}`} onClick={() => setShape(s)} aria-label={s} aria-pressed={shape === s}>
            <Avatar bot={{ color, shape: s, avatar: null, name: '' }} size={28} rest />
          </button>
        ))}
      </div>
    </div>
  )
  const colorRow = (
    <div className="form-row">
      <span className="label">Color</span>
      <div className="swatches newbot-colors">
        {COLORS.map((c) => (
          <button key={c} className={`color-pick${color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} aria-pressed={color === c} />
        ))}
      </div>
    </div>
  )

  if (guided && !phone) return (
    <Dialog title="New bot" onClose={close}>
      <BotMaker look={<>{preview}{shapeRow}{colorRow}</>} model={<>{modelRow}{hint}</>}
        onName={setName} onForm={() => setGuided(false)} onClose={close} onCreate={createFromCard} />
    </Dialog>
  )

  return (
    <Dialog title={phone ? 'Create new bot' : 'New bot'} onClose={close} sheet={phone}>
      <div className="newbot">
        {phone ? <>
          {preview}{nameRow}{modelRow}{hint}
          <details className="newbot-options">
            <summary>Bot settings</summary>
            <div className="newbot-options-fields">{options}</div>
          </details>
          {shapeRow}{colorRow}
        </> : (
          // Desktop: the fields on the left, the bot's look on the right, so the whole form fits without scrolling
          // and the shapes and colours sit in even rows (Owner, 8 Dec 2026: the dialog was cut off and uneven).
          <div className="newbot-cols">
            <div className="newbot-main">{nameRow}{modelRow}{hint}{options}</div>
            <div className="newbot-look">{preview}{shapeRow}{colorRow}</div>
          </div>
        )}
        {error && <div className="form-error">{error}</div>}
        <div className="dialog-foot">
          <button className="pill-btn newbot-cancel" onClick={close}>
            Cancel
          </button>
          <button className="pill-btn primary" disabled={!name.trim() || busy} onClick={() => void create()}>
            {busy ? 'Creating…' : 'Create bot'}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
