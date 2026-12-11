/** One step on the workflow board: its fields, its ports, Run step, and what the last run did there.
 *  KHA-84 (Contributor, 10 Dec 2026): menus with bot avatars and provider logos instead of the system's drop-downs, a model
 *  per Agent, Review and LLM step, a lock badge, and Details / Settings that the step's toolbar hides or shows. */
import { memo, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import {
  Bell, Bot, CalendarClock, CalendarDays, Check, Clapperboard, Clock, Copy, FolderOpen, Hand, Hourglass, Pause, ShieldCheck, ImageIcon, Lock,
  Paperclip, CircleHelp, FileText, GitFork, MessageSquareText, Play, Repeat, Send, Sparkles, StickyNote, X, Zap, type LucideIcon,
} from 'lucide-react'
import { Avatar } from '../Avatar'
import { AttachmentFields, FilePreviews } from './AttachmentFields'
import { MediaFields } from './MediaFields'
import { StepPicker, type PickOption } from './StepPicker'
import { BotPicker, StepModelPicker, type BoardBot } from './StepPickers'
import { branches, DAYS, kindInfo, NODE_W, triggerWords, type Branch, type NodeKind, type RunStep, type WfNode } from '../../lib/workflows'
import { shortModelName } from '../../lib/providers'

export const ICONS: Record<NodeKind, LucideIcon> = {
  trigger: Zap, prompt: MessageSquareText, asset: Paperclip, image: ImageIcon, video: Clapperboard, agent: Bot, llm: Sparkles, condition: GitFork, review: ShieldCheck, wait: Hourglass, approval: CircleHelp,
  output: Send, note: StickyNote,
}

export interface CardProps {
  node: WfNode
  bots: BoardBot[]
  step?: RunStep
  selected: boolean
  running: boolean
  /** Hidden by the toolbar's Settings and Details buttons (only while the app is open). */
  fieldsHidden?: boolean
  resultHidden?: boolean
  onField: (id: string, key: string, value: string) => void
  onFields: (id: string, patch: Record<string, string>) => void
  onGrab: (event: ReactPointerEvent, id: string) => void
  onPortOut: (event: ReactPointerEvent, id: string, branch?: Branch) => void
  onPortIn: (id: string) => void
  onRunStep: (id: string) => void
  onAnswer: (id: string, approve: boolean) => void
  onMenu: (event: ReactMouseEvent, id: string) => void
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="wfp-field"><span>{label}</span>{children}</div>
}

function Text({ node, name, placeholder, rows = 3, onField }: Pick<CardProps, 'node' | 'onField'> & { name: string; placeholder: string; rows?: number }) {
  return (
    <textarea className="wfp-input nodrag" rows={rows} value={node.fields[name] ?? ''} placeholder={placeholder} maxLength={8000}
      onChange={(e) => onField(node.id, name, e.target.value)} />
  )
}

function Choice({ node, name, options, fallback, onField }: Pick<CardProps, 'node' | 'onField'> & { name: string; options: PickOption[]; fallback?: string }) {
  return <StepPicker value={node.fields[name] || fallback || ''} options={options} onPick={(v) => onField(node.id, name, v)} />
}

/** Two choices side by side, like a segmented control. */
function Segments({ value, options, onPick }: { value: string; options: { value: string; label: string; icon: LucideIcon }[]; onPick: (v: string) => void }) {
  return (
    <div className="wfp-seg nodrag" role="radiogroup" onPointerDown={(e) => e.stopPropagation()}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? 'on' : ''} onClick={() => onPick(o.value)}>
          <o.icon size={13} /> {o.label}
        </button>
      ))}
    </div>
  )
}

const EVERY: PickOption[] = [
  { value: 'hour', label: 'Every hour', icon: <Repeat size={14} /> },
  { value: 'day', label: 'Every day', icon: <CalendarDays size={14} /> },
  { value: 'weekdays', label: 'Weekdays', icon: <CalendarDays size={14} />, hint: 'Monday to Friday' },
  { value: 'week', label: 'Once a week', icon: <CalendarClock size={14} /> },
]
const DAY_OPTIONS: PickOption[] = DAYS.map((d) => ({ value: d, label: d.replace(/^./, (c) => c.toUpperCase()) }))

function TriggerFields({ node, onField }: Pick<CardProps, 'node' | 'onField'>) {
  const f = node.fields
  return (
    <>
      <Segments value={f.trigger === 'schedule' ? 'schedule' : 'manual'} onPick={(v) => onField(node.id, 'trigger', v)}
        options={[{ value: 'manual', label: 'By hand', icon: Hand }, { value: 'schedule', label: 'Schedule', icon: CalendarClock }]} />
      {f.trigger === 'schedule' && <div className="wfp-well">
        <Field label="Repeat"><Choice node={node} name="every" options={EVERY} fallback="day" onField={onField} /></Field>
        {f.every === 'week' && <Field label="On"><Choice node={node} name="day" options={DAY_OPTIONS} fallback="mon" onField={onField} /></Field>}
        {f.every !== 'hour' && <Field label="At">
          <span className="wfp-time nodrag"><Clock size={13} aria-hidden />
            <input className="wfp-input" type="time" value={f.time || '08:00'} onChange={(e) => onField(node.id, 'time', e.target.value)} /></span>
        </Field>}
      </div>}
      <p className="wfp-note">{triggerWords(f)}</p>
    </>
  )
}

/** Image, video and LLM steps: a bot can write the prompt from what came in (the text above is its brief). */
function Writer({ node, bots, onField }: CardProps) {
  return <Field label="Prompt by"><BotPicker bots={bots} value={node.fields.writer ?? ''} empty="This text" emptyIcon
    onPick={(v) => onField(node.id, 'writer', v)} /></Field>
}

function ModelField({ node, bots, onFields, botField }: CardProps & { botField?: string }) {
  const bot = botField ? bots.find((b) => b.profile === node.fields[botField]) : undefined
  return <Field label="Model"><StepModelPicker provider={node.fields.provider ?? ''} model={node.fields.model ?? ''} bot={bot}
    onPick={(provider, model) => onFields(node.id, { provider, model })} /></Field>
}

const RETRIES: PickOption[] = [['0', 'No retries'], ['1', '1 retry'], ['2', '2 retries'], ['3', '3 retries']]
  .map(([value, label]) => ({ value: value!, label: label!, icon: <Repeat size={14} /> }))
const TARGETS: PickOption[] = [
  { value: 'notify', label: 'Notification', hint: 'On your devices', icon: <Bell size={14} /> },
  { value: 'file', label: 'Save to a folder', hint: 'Documents › Ghost Bot, with the files', icon: <FolderOpen size={14} /> },
]

function Fields(props: CardProps) {
  const { node, bots, onField } = props
  switch (node.kind) {
    case 'trigger': return <TriggerFields node={node} onField={onField} />
    case 'prompt': case 'note': return <Text node={node} name="text" onField={onField} rows={node.kind === 'note' ? 4 : 3}
      placeholder={node.kind === 'note' ? 'A note for yourself' : 'Text for the next step'} />
    case 'asset': return <AttachmentFields node={node} onField={onField} />
    case 'image': case 'video': return <>
      <MediaFields node={node} onField={onField} onFields={props.onFields} />
      <Writer {...props} />
    </>
    case 'agent': return <>
      <Field label="Bot"><BotPicker bots={bots} value={node.fields.bot ?? ''} onPick={(v) => onField(node.id, 'bot', v)} /></Field>
      <ModelField {...props} botField="bot" />
      <Text node={node} name="task" onField={onField} placeholder="The task. {{input}} is what the step before passes on." />
    </>
    case 'llm': return <>
      <ModelField {...props} />
      <Text node={node} name="prompt" onField={onField} placeholder="What the model should do with the input" />
      <Writer {...props} />
    </>
    case 'review': return <>
      <Field label="Bot"><BotPicker bots={bots} value={node.fields.bot ?? ''} onPick={(v) => onField(node.id, 'bot', v)} /></Field>
      <ModelField {...props} botField="bot" />
      <Text node={node} name="criteria" onField={onField} rows={2} placeholder="What good looks like, like: sharp, no text, a cat in it" />
      <Field label="Retries"><Choice node={node} name="retries" options={RETRIES} fallback="1" onField={onField} /></Field>
      <div className="wfp-branches"><span>Pass</span><span>Fail</span></div>
    </>
    case 'wait': return <Field label="Wait">
      <span className="wfp-suffix nodrag"><input className="wfp-input" type="number" min={1} max={1440} value={node.fields.minutes ?? '10'}
        onChange={(e) => onField(node.id, 'minutes', e.target.value)} /><small>min</small></span>
    </Field>
    case 'condition': return <>
      <Text node={node} name="rule" onField={onField} rows={2} placeholder="A yes or no question, like: Is the price below 100?" />
      <div className="wfp-branches"><span>Yes</span><span>No</span></div>
    </>
    case 'approval': return <>
      <Field label="Asks"><BotPicker bots={bots} value={node.fields.by ?? ''} empty="You" emptyIcon onPick={(v) => onField(node.id, 'by', v)} /></Field>
      <Text node={node} name="question" onField={onField} rows={2} placeholder={node.fields.by ? 'What the bot should check before it says yes' : 'What to ask you'} />
    </>
    case 'output': return <Field label="Send to"><Choice node={node} name="target" options={TARGETS} fallback="notify" onField={onField} /></Field>
  }
}

const STATE_WORDS: Record<string, string> = {
  running: 'Working', waiting: 'Waiting for you', done: 'Done', failed: 'Failed', declined: 'Declined', skipped: 'Skipped', interrupted: 'Cut off',
}

const STATE_ICON: Partial<Record<string, LucideIcon>> = { done: Check, failed: X, declined: X, interrupted: Pause }

/** The step's state as a small pill in its header: a live dot while it works or waits, a tick when done. */
function StatePill({ step }: { step: RunStep }) {
  const Icon = STATE_ICON[step.state]
  return (
    <span className={`wfp-pill state-${step.state}`}>
      {step.state === 'running' || step.state === 'waiting' ? <i className="wfp-pill-dot" aria-hidden="true" /> : Icon ? <Icon size={11} /> : null}
      {STATE_WORDS[step.state] ?? step.state}{step.branch ? `: ${step.branch}` : ''}
    </span>
  )
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  const copy = () => {
    navigator.clipboard?.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1400) }).catch(() => setDone(false))
  }
  return (
    <button type="button" className="wfp-copy nodrag" aria-label="Copy the result" data-tip={done ? 'Copied' : 'Copy'}
      onPointerDown={(e) => e.stopPropagation()} onClick={copy}>
      {done ? <Check size={13} /> : <Copy size={13} />}
    </button>
  )
}

/** What the last run did here: the answer, the files, an error, or the question waiting for you. */
function StepResult({ node, step, onAnswer }: { node: WfNode; step: RunStep; onAnswer: CardProps['onAnswer'] }) {
  const output = step.output && step.state === 'done' && !['trigger', 'asset', 'image', 'video'].includes(node.kind)
  if (!(step.state === 'waiting' || step.error || step.file || step.files?.length || output || step.prompt || step.reason || step.until)) return null
  return (
    <div className={`wfp-result state-${step.state}`}>
      {output && <div className="wfp-result-head"><span>Result</span><CopyButton text={step.output ?? ''} /></div>}
      {step.state === 'waiting' && node.kind === 'approval' && !node.fields.by && <div className="wfp-approve">
        <p>{step.question}</p>
        <div><button className="pill-btn primary nodrag" onClick={() => onAnswer(node.id, true)}>Approve</button>
          <button className="pill-btn nodrag" onClick={() => onAnswer(node.id, false)}>Decline</button></div>
      </div>}
      {step.prompt && <p className="wfp-meta"><b>{step.bot ? 'Prompt written' : 'Prompt'}:</b> {step.prompt}</p>}
      {step.reason && <p className="wfp-meta"><b>{step.attempt && step.attempt > 1 ? `Try ${step.attempt}: ` : ''}</b>{step.reason}</p>}
      {step.until && step.state === 'running' && <p className="wfp-meta">Goes on at {new Date(step.until * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>}
      {step.error && <p className="wfp-error">{step.error}</p>}
      {step.file && <p className="wfp-file"><FileText size={12} /> Saved in {step.file.split(/[\\/]/).pop()}</p>}
      {step.files && step.files.length > 0 && <FilePreviews files={step.files} />}
      {output && <p className="wfp-output">{step.output}</p>}
    </div>
  )
}

/** A short line under the step's name: who or what does it. */
function subtitle(node: WfNode, bots: BoardBot[]): string {
  const f = node.fields
  const model = f.model ? ` · ${shortModelName(f.model)}` : ''
  if (node.kind === 'agent' || node.kind === 'review') return (bots.find((b) => b.profile === f.bot)?.name ?? 'No bot yet') + model
  if (node.kind === 'llm') return f.model ? shortModelName(f.model) : 'Default model'
  if (node.kind === 'wait') return `${f.minutes || '10'} min`
  if (node.kind === 'approval') return f.by ? `${bots.find((b) => b.profile === f.by)?.name ?? f.by} decides` : 'You decide'
  if (node.kind === 'trigger') return triggerWords(f)
  if (node.kind === 'output') return f.target === 'file' ? 'Saves a file' : 'Sends a notification'
  if (node.kind === 'image' || node.kind === 'video') return f.model || f.provider || 'Default model'
  return kindInfo(node.kind).group === 'Board' ? '' : kindInfo(node.kind).hint.split(/[;,]/)[0]!
}

export const WorkflowNodeCard = memo(function WorkflowNodeCard(props: CardProps) {
  const { node, step, bots, selected, running, fieldsHidden, resultHidden, onGrab, onPortOut, onPortIn, onRunStep, onAnswer, onMenu } = props
  const info = kindInfo(node.kind)
  const Icon = ICONS[node.kind] ?? Sparkles
  const runnable = node.kind !== 'note' && node.kind !== 'trigger'
  const sub = subtitle(node, bots)
  const bot = node.kind === 'agent' || node.kind === 'review' ? bots.find((b) => b.profile === node.fields.bot) : undefined
  return (
    <div className={`wfp-node kind-${node.kind}${selected ? ' selected' : ''}${node.locked ? ' locked' : ''}${step ? ` state-${step.state}` : ''}`}
      style={{ transform: `translate(${node.x}px, ${node.y}px)`, width: NODE_W }} data-node={node.id}
      onPointerUp={() => onPortIn(node.id)} onContextMenu={(e) => onMenu(e, node.id)}>
      <div className="wfp-node-head" onPointerDown={(e) => onGrab(e, node.id)}>
        {bot ? <span className="wfp-node-avatar" aria-hidden="true"><Avatar bot={bot} size={32} rest /><i><Icon size={10} /></i></span>
          : <span className="wfp-node-icon" aria-hidden="true"><Icon size={15} /></span>}
        <span className="wfp-node-title"><b>{info.label}</b>{sub && <small>{sub}</small>}</span>
        {node.locked && <span className="wfp-lock" aria-label="Locked"><Lock size={12} /></span>}
        {step && <StatePill step={step} />}
        {runnable && <button className="wfp-node-run nodrag" disabled={running} aria-label="Run this step" data-tip="Run this step"
          onPointerDown={(e) => e.stopPropagation()} onClick={() => onRunStep(node.id)}><Play size={12} /></button>}
      </div>
      {!fieldsHidden && <div className="wfp-node-body"><Fields {...props} /></div>}
      {step && !resultHidden && <StepResult node={node} step={step} onAnswer={onAnswer} />}
      {info.ins && <span className="wfp-port in" aria-hidden="true" />}
      {info.outs && !branches(node.kind) && <span className="wfp-port out" onPointerDown={(e) => onPortOut(e, node.id)} />}
      {branches(node.kind) && <>
        <span className="wfp-port out yes" aria-label="Yes" onPointerDown={(e) => onPortOut(e, node.id, 'yes')} />
        <span className="wfp-port out no" aria-label="No" onPointerDown={(e) => onPortOut(e, node.id, 'no')} />
      </>}
    </div>
  )
})
