/** The Routines window on the Mac, PC and web (KHA-164, Owner 25 Dec 2026): what every bot does on a schedule, what failed,
 *  Run now, and one editor to change, move or make one. The bot's own panel opens the same editor as a dialog. */
import '../styles/routines.css'
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import { Play, X } from 'lucide-react'
import { ask } from '../lib/ask'
import { hub } from '../lib/hub'
import { homeBot } from '../lib/home'
import { usePhoneLayout } from '../lib/phoneLayout'
import { useRoutineReads, useRoutines } from '../lib/routinesLive'
import {
  botNote, botOrder, draftFrom, draftOf, emptyDraft, groupRoutines, modelNote, modelPicks, needsLook, noteOf, ownWhen, readWhen, saveBody, sayWhen,
  suggestBody, sumLine, whenPicks, writeWhen, type RoutineDraft, type RoutineRow, type Suggested,
} from '../lib/routinesPage'
import { useGroove } from '../lib/store'
import { modelLabel } from '../lib/teamRouter'
import { Avatar } from './Avatar'
import { Dialog } from './NewBotDialog'
import { PageShell } from './Pages'

/** 'new' asks for one sentence first. */
type Editing = RoutineDraft | 'new'
const DAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']]

export function RoutinesPage() {
  const { data, error, late } = useRoutines()
  const phone = usePhoneLayout()
  const [editing, setEditing] = useState<Editing | null>(null)
  useRoutineReads(true)
  const close = () => setEditing(null)
  const groups = groupRoutines(data?.routines ?? [])
  const open = editing && editing !== 'new' ? editing.id : undefined
  return (
    <>
      <PageShell title="Routines" sub={data?.routines.length ? sumLine(data.routines) : 'What your bots do on a schedule'}
        tools={<button className="pill-btn" onClick={() => setEditing('new')} disabled={!data}>New routine</button>}>
        <div className="routines">
          {error && <div className="form-error" role="alert">{error}</div>}
          {!data && <div className="empty-note">{late ? 'Your computer is slow to answer. Trying again…' : 'Loading routines…'}</div>}
          {data && late && <div className="empty-note" role="status">Your computer is slow to answer. This is the last list.</div>}
          {data && !groups.length && <div className="empty-note">No routines yet. Press New routine and say what should happen, and when.</div>}
          {groups.map((g) => (
            <section key={g.name} aria-label={g.name}>
              <h2>{g.name}</h2>
              <div className="routines-card">
                {g.rows.map((r) => <RoutineLine key={`${r.profile}:${r.id}`} r={r} open={open === r.id} onEdit={() => setEditing(draftOf(r))} />)}
              </div>
            </section>
          ))}
          {!!data?.failed.length && <FailedBots profiles={data.failed} />}
        </div>
      </PageShell>
      {phone
        ? <AnimatePresence>{editing && <RoutineDialog key="routine" start={editing} onClose={close} />}</AnimatePresence>
        : editing && <RoutineSide key={editing === 'new' ? 'new' : `${editing.from}:${editing.id}`} start={editing} onClose={close} />}
    </>
  )
}

function FailedBots({ profiles }: { profiles: string[] }) {
  const name = useBotName()
  return <div className="empty-note">Could not read the routines of {profiles.map(name).join(', ')}.</div>
}

function useBotName() {
  const bots = useGroove((s) => s.bots)
  return (profile: string) => bots.find((b) => b.profile === profile)?.name ?? profile
}

function RoutineLine({ r, open, onEdit }: { r: RoutineRow; open: boolean; onEdit: () => void }) {
  const bot = useGroove((s) => s.bots.find((b) => b.profile === r.profile))
  const run = useRoutines((s) => s.run)
  const toggle = useRoutines((s) => s.toggle)
  const name = bot?.name ?? r.profile
  const dismiss = useRoutines((s) => s.dismiss)
  const note = noteOf(r, name)
  const bad = needsLook(r)
  return (
    <div className={`routines-row${open ? ' open' : ''}${r.enabled ? '' : ' off'}`}>
      <div className="routines-left">
      <button className="routines-main" onClick={onEdit} aria-label={`Edit ${r.name}`}>
        {bot && <Avatar bot={bot} size={38} rest />}
        <span className="routines-text">
          <span className="routines-name">{r.name}</span>
          <span className="routines-sub">{name} · {sayWhen(ownWhen(r).when)}</span>
          {!bad && <span className={`routines-note ${note.tone}`}>{note.text}</span>}
        </span>
      </button>
      {bad && <div className="routines-failed"><span className="routines-note bad">{note.text}</span>
        <button className="icon-btn" onClick={() => void dismiss(r)} title="Clear this error" aria-label={`Clear the error of ${r.name}`}><X size={14} /></button></div>}
      </div>
      <button className={`pill-btn routines-run${bad ? ' primary' : ''}`} disabled={r.running} onClick={() => void run(r)} aria-label={`Run ${r.name} now`}>
        {r.running ? 'Running…' : <><Play size={13} fill="currentColor" aria-hidden="true" />Run now</>}
      </button>
      <button className="switch" role="switch" aria-checked={r.enabled} aria-label={`${r.name} on or off`} onClick={() => void toggle(r, !r.enabled)} />
    </div>
  )
}

const titleOf = (draft: RoutineDraft | null) => (draft?.id ? 'Edit routine' : 'New routine')

/** On the Mac and PC the editor stands beside the list. */
function RoutineSide({ start, onClose }: { start: Editing; onClose: () => void }) {
  const [draft, setDraft] = useState(start === 'new' ? null : start)
  const title = titleOf(draft)
  return (
    <aside className="routines-side" aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      <header className="drag" data-tauri-drag-region>
        <h2>{title}</h2>
        <button className="icon-btn no-drag" onClick={onClose} aria-label="Close"><X size={17} /></button>
      </header>
      <div className="routines-side-body scroll"><RoutineEditor draft={draft} setDraft={setDraft} onClose={onClose} /></div>
    </aside>
  )
}

export function RoutineDialog({ start, onClose }: { start: Editing; onClose: () => void }) {
  const phone = usePhoneLayout()
  const [draft, setDraft] = useState(start === 'new' ? null : start)
  return <Dialog title={titleOf(draft)} sheet={phone} onClose={onClose}><RoutineEditor draft={draft} setDraft={setDraft} onClose={onClose} /></Dialog>
}

type SetDraft = (d: RoutineDraft) => void
function RoutineEditor({ draft, setDraft, onClose }: { draft: RoutineDraft | null; setDraft: SetDraft; onClose: () => void }) {
  return draft ? <RoutineForm key={`${draft.from}:${draft.id}`} draft={draft} setDraft={setDraft} onClose={onClose} /> : <RoutineSentence onDraft={setDraft} />
}

/** One sentence; the hub suggests the name, the bot, the time and the model. Nothing is made yet. */
function RoutineSentence({ onDraft }: { onDraft: SetDraft }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const gone = useRef(false)
  useEffect(() => { gone.current = false; return () => { gone.current = true } }, [])
  const suggest = async () => {
    if (!text.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const { routine } = await hub.rest<{ routine: Suggested }>('/api/routines/suggest', suggestBody(text))
      if (!gone.current) onDraft(draftFrom(routine))
    } catch (e) {
      if (!gone.current) { setError((e as Error).message); setBusy(false) }
    }
  }
  const byHand = () => {
    const { bots } = useGroove.getState()
    onDraft({ ...emptyDraft(homeBot(bots)?.profile ?? bots[0]?.profile), prompt: text.trim() })
  }
  return (
    <form className="routines-form" onSubmit={(e) => { e.preventDefault(); void suggest() }}>
      <label className="routines-field"><span className="big">What should happen, and when?</span>
        <textarea className="field" rows={3} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} autoFocus maxLength={600}
          placeholder="Every Friday at 17:00, give me 5 video ideas from this week’s fights"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void suggest() } }} />
        <small>One sentence is enough. You see the bot, the time and the model before anything is made.</small></label>
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="pill-btn primary" type="submit" disabled={busy || !text.trim()}>{busy ? 'Finding the right bot…' : 'Continue'}</button>
      <button className="routines-plain" type="button" onClick={byHand}>Fill it in myself</button>
    </form>
  )
}

function Chip({ on, onClick, disabled, children }: { on: boolean; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return <button type="button" className={`routines-chip${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick} disabled={disabled}>{children}</button>
}

function RoutineForm({ draft: d, setDraft, onClose }: { draft: RoutineDraft; setDraft: SetDraft; onClose: () => void }) {
  const data = useRoutines((s) => s.data)
  const save = useRoutines((s) => s.save)
  const remove = useRoutines((s) => s.remove)
  const bots = useGroove((s) => s.bots)
  const name = useBotName()
  const [first] = useState(d.best || d.profile)
  const [picks] = useState(() => whenPicks(d))
  const [allBots, setAllBots] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const put = (patch: Partial<RoutineDraft>) => setDraft({ ...d, ...patch })

  const order = botOrder(bots, first)
  const shown = allBots ? order : order.filter((b, i) => i < 4 || b.profile === d.profile)
  const same = d.same && data?.routines.find((r) => r.id === d.same!.id && r.profile === d.same!.profile)
  const note = botNote(d, name)

  const work = async (job: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try { await job(); onClose() } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const submit = () => {
    const made = saveBody(d, data?.offset)
    if ('missing' in made) setError(made.missing)
    else void work(() => save(made.body))
  }
  const drop = async () => {
    if (await ask(`Delete ${d.name || 'this routine'}? It stops running.`, { confirm: 'Delete', danger: true })) void work(() => remove({ id: d.id!, profile: d.from }))
  }
  return (
    <form className="routines-form" onSubmit={(e) => { e.preventDefault(); if (!busy) submit() }}>
      {same && (
        <div className="routines-same">
          <span>{name(same.profile)} already has “{same.name}”, which does much the same.</span>
          <button type="button" className="pill-btn sm" onClick={() => setDraft(draftOf(same))}>Open it</button>
        </div>
      )}
      <label className="routines-field"><span>Name</span>
        <input className="field" value={d.name} onChange={(e) => put({ name: e.target.value })} maxLength={80} placeholder="Morning briefing" /></label>
      <label className="routines-field"><span>What to do</span>
        <textarea className="field" rows={5} value={d.prompt} onChange={(e) => put({ prompt: e.target.value })} placeholder="Check my calendar and to-dos, then give me a short brief for today." /></label>
      <div className="routines-field" role="group" aria-label="Bot"><span>Bot</span>
        <div className="routines-chips">
          {shown.map((b) => (
            <Chip key={b.profile} on={d.profile === b.profile} disabled={d.tied && b.profile !== d.profile} onClick={() => put({ profile: b.profile })}>
              <Avatar bot={b} size={20} rest />{b.name}{d.best === b.profile && <em>best fit</em>}
            </Chip>
          ))}
          {!allBots && shown.length < order.length && !d.tied && <Chip on={false} onClick={() => setAllBots(true)}>More</Chip>}
        </div>
        {note && <small>{note}</small>}</div>
      <WhenField d={d} picks={picks} put={put} />
      <div className="routines-field" role="group" aria-label="Model"><span>Model</span>
        <div className="routines-chips">
          <Chip on={!d.model} onClick={() => put({ model: null })}>Automatic</Chip>
          {modelPicks(data, d.model).map((m) => <Chip key={m.model} on={d.model?.model === m.model} onClick={() => put({ model: m })}>{modelLabel(m.model)}</Chip>)}
        </div>
        <small>{modelNote(d, data, name(d.profile), modelLabel)}</small></div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <button className="pill-btn primary" type="submit" disabled={busy}>{busy ? 'Saving…' : d.id ? 'Save' : 'Create routine'}</button>
      {d.id && <button className="routines-plain danger" type="button" disabled={busy} onClick={() => void drop()}>Delete routine</button>}
    </form>
  )
}

/** Quick picks, or any days at any time. */
function WhenField({ d, picks, put }: { d: RoutineDraft; picks: string[]; put: (patch: Partial<RoutineDraft>) => void }) {
  const [other, setOther] = useState(!d.when)
  const [days, setDays] = useState<number[]>(() => readWhen(d.when)?.days ?? [])
  const [time, setTime] = useState(() => readWhen(d.when)?.time ?? '')
  const custom = (list: number[], at: string) => {
    setDays(list)
    setTime(at)
    put({ when: writeWhen(list, at) ?? '' })
  }
  const openOther = () => {
    const now = readWhen(d.when)
    setOther(true)
    custom(now?.days ?? days, now?.time || time || '09:00')
  }
  return (
    <div className="routines-field" role="group" aria-label="When"><span>When</span>
      <div className="routines-chips">
        {picks.map((when) => <Chip key={when} on={!other && d.when === when} onClick={() => { setOther(false); put({ when }) }}>{sayWhen(when)}</Chip>)}
        <Chip on={other} onClick={openOther}>Other</Chip>
      </div>
      {other && (
        <div className="routines-other">
          <div className="routines-days">
            {DAYS.map(([n, label]) => (
              <button key={n} type="button" aria-pressed={!days.length || days.includes(n)} aria-label={label}
                onClick={() => {
                  const all = days.length ? days : DAYS.map(([x]) => x)
                  const next = all.includes(n) ? all.filter((x) => x !== n) : [...all, n]
                  custom(next.length === 7 ? [] : next.length ? next : [n], time)
                }}>{label}</button>
            ))}
          </div>
          <input className="field" value={time} onChange={(e) => custom(days, e.target.value)} aria-label="Time" placeholder="09:00" inputMode="numeric" maxLength={5} />
          <small>{d.when ? sayWhen(d.when) : 'Type a time like 09:00.'}</small>
        </div>
      )}
      {d.theirClock && !other && d.when === d.was?.when && <small>This time is on the clock of the computer the bots run on.</small>}
    </div>
  )
}
