import { useEffect, useRef, useState } from 'react'
import { fromDraft, needsCheck, newAnswers, scheduleLine, testLines, toDraft } from '../lib/botMaker'
import type { CardDraft, MakerCard, MakerCovered, MakerQuestion, MakerResult, MakerTest } from '../lib/botMaker'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'

type Step = 'say' | 'covered' | 'questions' | 'card'

/** Something the owner has to read before the next click. The footer sticks to the bottom, so it scrolls clear of it. */
function Told({ lines, bad }: { lines: string[]; bad?: boolean }) {
  const at = useRef<HTMLDivElement>(null)
  const said = lines.join('\n')
  useEffect(() => { if (said) at.current?.scrollIntoView({ block: 'nearest' }) }, [said])
  if (!said) return null
  return <div ref={at} className={bad ? 'form-error botmaker-told' : 'botmaker-note botmaker-told'} role={bad ? 'alert' : 'status'}>{lines.map((line) => <span key={line}>{line}</span>)}</div>
}

/** The guided New bot screen (KHA-156): one sentence, at most three questions, then the finished job card to look over.
 *  Nothing is created before Create bot. The plain form stays one click away. */
export function BotMaker({ look, model, onName, onForm, onClose, onCreate }: {
  look: React.ReactNode; model: React.ReactNode
  onName: (name: string) => void; onForm: () => void; onClose: () => void; onCreate: (card: MakerCard) => Promise<void>
}) {
  const sections = useGroove((s) => s.sections)
  const bots = useGroove((s) => s.bots)
  const openBot = useGroove((s) => s.openBot)
  const [step, setStep] = useState<Step>('say')
  const [text, setText] = useState('')
  const [covered, setCovered] = useState<MakerCovered | null>(null)
  const [questions, setQuestions] = useState<MakerQuestion[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [card, setCard] = useState<MakerCard | null>(null)
  const [draft, setDraft] = useState<CardDraft | null>(null)
  const [test, setTest] = useState<MakerTest | null>(null)
  const [notes, setNotes] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])

  /** One step at a time; an answer that arrives after the dialog closed changes nothing. */
  const run = async (doing: string, work: () => Promise<void>) => {
    if (busy) return
    setBusy(doing)
    setError('')
    try {
      await work()
    } catch (e) {
      if (here.current) setError((e as Error).message)
    } finally {
      if (here.current) setBusy('')
    }
  }
  const show = (result: MakerResult) => {
    setCard(result.card)
    setDraft(toDraft(result.card))
    setTest(result.test)
    setNotes(result.notes)
    onName(result.card.name)
  }
  const write = async (answers?: { ask: string; answer: string }[]) => {
    const result = await hub.rest<MakerResult>('/api/bots/maker/draft', { text, ...(answers ? { answers } : {}) })
    if (!here.current) return
    show(result)
    setQuestions(result.questions ?? [])
    setPicked((result.questions ?? []).map((q) => q.guess))
    setStep(result.questions?.length ? 'questions' : 'card')
  }
  const start = () => run('Checking your bots…', async () => {
    const found = await hub.rest<{ covered: MakerCovered | null }>('/api/bots/maker/start', { text })
    if (!here.current) return
    setCovered(found.covered)
    if (found.covered) return setStep('covered')
    setBusy('Writing the job card…')
    await write()
  })
  const answer = () => {
    const answers = newAnswers(questions, picked)
    if (!answers) return setStep('card') // the card was written with these answers already
    void run('Writing the job card…', () => write(answers))
  }
  const create = () => run('Creating…', async () => {
    if (!card || !draft) return
    const now = fromDraft(card, draft)
    if (needsCheck(card, now)) {
      setBusy('Checking your changes…')
      const checked = await hub.rest<MakerResult>('/api/bots/maker/check', { card: now })
      if (!here.current) return
      if (checked.problems?.length) return setError(checked.problems.join(' '))
      const news = [...checked.notes, ...testLines(checked.test)]
      show(checked)
      if (news.length) return // shown above the button; Create bot again is the owner's OK
      setBusy('Creating…')
      return onCreate(checked.card)
    }
    await onCreate(now)
  })
  const change = (patch: Partial<CardDraft>) => {
    setDraft((d) => d && { ...d, ...patch })
    if (patch.name !== undefined) onName(patch.name)
  }

  const foot = (action: string, go: () => void, off = false, second?: React.ReactNode) => (
    <>
      <Told lines={error ? [error] : []} bad />
      <div className="dialog-foot">
        {second ?? <button className="pill-btn ghost botmaker-form" onClick={onForm} disabled={Boolean(busy)}>Fill in the form yourself</button>}
        {!second && <button className="pill-btn" onClick={onClose}>Cancel</button>}
        <button className="pill-btn primary" onClick={go} disabled={off || Boolean(busy)}><span aria-live="polite">{busy || action}</span></button>
      </div>
    </>
  )

  if (step === 'say') return (
    <div className="newbot">
      <label className="form-row">
        <span className="label">What should this bot do for you?</span>
        <textarea className="field botmaker-say" rows={3} value={text} maxLength={600} autoFocus onChange={(e) => setText(e.target.value)}
          placeholder="Keep track of what my car costs me." onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && text.trim()) { e.preventDefault(); void start() } }} />
      </label>
      <small className="newbot-hint">One sentence is enough. You see everything before the bot is made.</small>
      {foot('Continue', () => void start(), text.trim().split(/\s+/).length < 2)}
    </div>
  )

  if (step === 'covered' && covered) return (
    <div className="newbot">
      <div className="botmaker-note">
        <b>{covered.name} already does this.</b>
        <span>{covered.job}</span>
      </div>
      {foot(`Open ${covered.name} instead`, () => { onClose(); void openBot(covered.profile) }, false,
        <button className="pill-btn ghost botmaker-form" disabled={Boolean(busy)} onClick={() => void run('Writing the job card…', () => write())}>Make a new bot anyway</button>)}
    </div>
  )

  if (step === 'questions') return (
    <div className="newbot">
      {questions.map((q, i) => (
        <div className="form-row" key={q.ask} role="group" aria-label={q.ask}>
          <span className="label">{q.ask}</span>
          <div className="seg">
            {q.options.map((o) => (
              <button key={o} className={`seg-item${picked[i] === o ? ' on' : ''}`} aria-pressed={picked[i] === o}
                onClick={() => setPicked((all) => all.map((was, n) => (n === i ? o : was)))}>{o}</button>
            ))}
          </div>
        </div>
      ))}
      {foot('Continue', answer)}
    </div>
  )

  if (!card || !draft) return null
  const hands = Object.entries(card.hands_to).map(([id, what]) => ({ name: bots.find((b) => b.profile === id)?.name ?? id, what }))
  const told = [...notes, ...testLines(test)]
  return (
    <div className="newbot">
      <div className="newbot-cols">
        <div className="newbot-main">
          <label className="form-row">
            <span className="label">Name</span>
            <input className="field" value={draft.name} maxLength={32} onChange={(e) => change({ name: e.target.value })} />
          </label>
          <label className="form-row">
            <span className="label">Title</span>
            <input className="field" value={draft.role} maxLength={60} onChange={(e) => change({ role: e.target.value })} />
          </label>
          <label className="form-row">
            <span className="label">Job, one thing per line</span>
            <textarea className="field" rows={4} value={draft.owns} onChange={(e) => change({ owns: e.target.value })} />
          </label>
          <label className="form-row">
            <span className="label">Messages it should get, one per line</span>
            <textarea className="field botmaker-examples" rows={6} value={draft.examples} onChange={(e) => change({ examples: e.target.value })} />
          </label>
          <div className="form-row">
            <span className="label">Group</span>
            <div className="seg">
              {[...sections, ''].map((s) => (
                <button key={s || 'none'} className={`seg-item${draft.group === s ? ' on' : ''}`} aria-pressed={draft.group === s} onClick={() => change({ group: s })}>{s || 'None'}</button>
              ))}
            </div>
          </div>
          {card.schedule.length > 0 && (
            <div className="form-row">
              <span className="label">Does this by itself</span>
              {card.schedule.map((s, i) => (
                <label className="botmaker-routine" key={`${s.title}${s.cron}`}>
                  <input type="checkbox" checked={draft.on[i] ?? false} onChange={(e) => change({ on: draft.on.map((was, n) => (n === i ? e.target.checked : was)) })} />
                  <span><b>{scheduleLine(s)}</b><small>{s.what}</small></span>
                </label>
              ))}
            </div>
          )}
          <details className="botmaker-more">
            <summary>How it works and what it leaves to others</summary>
            <label className="form-row">
              <span className="label">How it works</span>
              <textarea className="field" rows={6} value={draft.persona} onChange={(e) => change({ persona: e.target.value })} />
            </label>
            <label className="form-row">
              <span className="label">What it never does, one per line</span>
              <textarea className="field" rows={3} value={draft.never} onChange={(e) => change({ never: e.target.value })} />
            </label>
            {hands.length > 0 && <p>Sends you on to: {hands.map((h) => `${h.name} (${h.what})`).join(', ')}.</p>}
          </details>
        </div>
        <div className="newbot-look">{look}{model}</div>
      </div>
      <small className="newbot-hint">Like every bot, it asks you before it sends, posts, deletes or changes anything. Only the Buyer can pay.</small>
      <Told lines={told} />
      {foot('Create bot', () => void create(), !draft.name.trim() || !draft.owns.trim())}
    </div>
  )
}
