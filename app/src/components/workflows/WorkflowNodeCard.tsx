/** One step on the workflow board: its fields, its ports, Run step, and what the last run did there. */
import { memo, type PointerEvent as ReactPointerEvent } from 'react'
import { Bot, Check, Clapperboard, Hourglass, Pause, ShieldCheck, ImageIcon, Paperclip, CircleHelp, FileText, GitFork, MessageSquareText, Play, Send, Sparkles, StickyNote, X, Zap, type LucideIcon } from 'lucide-react'
import { AttachmentFields, FilePreviews } from './AttachmentFields'
import { MediaFields } from './MediaFields'
import { branches, DAYS, kindInfo, NODE_W, triggerWords, type Branch, type NodeKind, type RunStep, type WfNode } from '../../lib/workflows'

const ICONS: Record<NodeKind, LucideIcon> = {
  trigger: Zap, prompt: MessageSquareText, asset: Paperclip, image: ImageIcon, video: Clapperboard, agent: Bot, llm: Sparkles, condition: GitFork, review: ShieldCheck, wait: Hourglass, approval: CircleHelp,
  output: Send, note: StickyNote,
}

export interface CardProps {
  node: WfNode
  bots: { profile: string; name: string }[]
  step?: RunStep
  selected: boolean
  running: boolean
  onField: (id: string, key: string, value: string) => void
  onGrab: (event: ReactPointerEvent, id: string) => void
  onPortOut: (event: ReactPointerEvent, id: string, branch?: Branch) => void
  onPortIn: (id: string) => void
  onRunStep: (id: string) => void
  onAnswer: (id: string, approve: boolean) => void
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="wfp-field"><span>{label}</span>{children}</label>
}

function Text({ node, name, placeholder, rows = 3, onField }: Pick<CardProps, 'node' | 'onField'> & { name: string; placeholder: string; rows?: number }) {
  return (
    <textarea className="wfp-input nodrag" rows={rows} value={node.fields[name] ?? ''} placeholder={placeholder} maxLength={8000}
      onChange={(e) => onField(node.id, name, e.target.value)} />
  )
}

function Select({ node, name, options, onField }: Pick<CardProps, 'node' | 'onField'> & { name: string; options: [string, string][] }) {
  return (
    <select className="wfp-input nodrag" value={node.fields[name] ?? ''} onChange={(e) => onField(node.id, name, e.target.value)}>
      {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  )
}

function TriggerFields({ node, onField }: Pick<CardProps, 'node' | 'onField'>) {
  const f = node.fields
  return (
    <>
      <Field label="Starts"><Select node={node} name="trigger" onField={onField} options={[['manual', 'By hand'], ['schedule', 'On a schedule']]} /></Field>
      {f.trigger === 'schedule' && <>
        <Field label="Every"><Select node={node} name="every" onField={onField}
          options={[['hour', 'Hour'], ['day', 'Day'], ['weekdays', 'Weekday'], ['week', 'Week']]} /></Field>
        {f.every === 'week' && <Field label="On"><Select node={node} name="day" onField={onField}
          options={DAYS.map((d) => [d, d.replace(/^./, (c) => c.toUpperCase())])} /></Field>}
        {f.every !== 'hour' && <Field label="At">
          <input className="wfp-input nodrag" type="time" value={f.time || '08:00'} onChange={(e) => onField(node.id, 'time', e.target.value)} />
        </Field>}
      </>}
      <p className="wfp-note">{triggerWords(f)}</p>
    </>
  )
}

/** Image, video and LLM steps: a bot can write the prompt from what came in (the text above is its brief). */
function Writer({ node, bots, onField }: CardProps) {
  return <Field label="Prompt by"><Select node={node} name="writer" onField={onField}
    options={[['', 'This text'], ...bots.map((b): [string, string] => [b.profile, b.name])]} /></Field>
}

function Fields(props: CardProps) {
  const { node, bots, onField } = props
  switch (node.kind) {
    case 'trigger': return <TriggerFields node={node} onField={onField} />
    case 'prompt': case 'note': return <Text node={node} name="text" onField={onField} rows={node.kind === 'note' ? 4 : 3}
      placeholder={node.kind === 'note' ? 'A note for yourself' : 'Text for the next step'} />
    case 'asset': return <AttachmentFields node={node} onField={onField} />
    case 'image': case 'video': return <>
      <MediaFields node={node} onField={onField} />
      <Writer {...props} />
    </>
    case 'agent': return <>
      <Field label="Bot"><Select node={node} name="bot" onField={onField} options={[['', 'Pick a bot'], ...bots.map((b): [string, string] => [b.profile, b.name])]} /></Field>
      <Text node={node} name="task" onField={onField} placeholder="The task. {{input}} is what the step before passes on." />
    </>
    case 'llm': return <>
      <Text node={node} name="prompt" onField={onField} placeholder="What the model should do with the input" />
      <Writer {...props} />
    </>
    case 'review': return <>
      <Field label="Bot"><Select node={node} name="bot" onField={onField} options={[['', 'Pick a bot'], ...bots.map((b): [string, string] => [b.profile, b.name])]} /></Field>
      <Text node={node} name="criteria" onField={onField} rows={2} placeholder="What good looks like, like: sharp, no text, a cat in it" />
      <Field label="Retries"><Select node={node} name="retries" onField={onField} options={[['0', 'None'], ['1', '1'], ['2', '2'], ['3', '3']]} /></Field>
      <div className="wfp-branches"><span>Pass</span><span>Fail</span></div>
    </>
    case 'wait': return <Field label="Minutes">
      <input className="wfp-input nodrag" type="number" min={1} max={1440} value={node.fields.minutes ?? '10'} onChange={(e) => onField(node.id, 'minutes', e.target.value)} />
    </Field>
    case 'condition': return <>
      <Text node={node} name="rule" onField={onField} rows={2} placeholder="A yes or no question, like: Is the price below 100?" />
      <div className="wfp-branches"><span>Yes</span><span>No</span></div>
    </>
    case 'approval': return <>
      <Field label="Asks"><Select node={node} name="by" onField={onField} options={[['', 'You'], ...bots.map((b): [string, string] => [b.profile, b.name])]} /></Field>
      <Text node={node} name="question" onField={onField} rows={2} placeholder={node.fields.by ? 'What the bot should check before it says yes' : 'What to ask you'} />
    </>
    case 'output': return <Field label="Send to"><Select node={node} name="target" onField={onField}
      options={[['notify', 'Notification on your devices'], ['file', 'A folder in Documents › Ghost Bot, with the files']]} /></Field>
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

/** What the last run did here: the answer, the files, an error, or the question waiting for you. */
function StepResult({ node, step, onAnswer }: { node: WfNode; step: RunStep; onAnswer: CardProps['onAnswer'] }) {
  const output = step.output && step.state === 'done' && !['trigger', 'asset', 'image', 'video'].includes(node.kind)
  if (!(step.state === 'waiting' || step.error || step.file || step.files?.length || output || step.prompt || step.reason || step.until)) return null
  return (
    <div className={`wfp-result state-${step.state}`}>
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
function subtitle(node: WfNode, bots: CardProps['bots']): string {
  const f = node.fields
  if (node.kind === 'agent' || node.kind === 'review') return bots.find((b) => b.profile === f.bot)?.name ?? 'No bot yet'
  if (node.kind === 'wait') return `${f.minutes || '10'} min`
  if (node.kind === 'approval') return f.by ? `${bots.find((b) => b.profile === f.by)?.name ?? f.by} decides` : 'You decide'
  if (node.kind === 'trigger') return triggerWords(f)
  if (node.kind === 'image' || node.kind === 'video') return f.model || f.provider || 'Pick a model'
  return kindInfo(node.kind).group === 'Board' ? '' : kindInfo(node.kind).hint.split(/[;,]/)[0]
}

export const WorkflowNodeCard = memo(function WorkflowNodeCard(props: CardProps) {
  const { node, step, bots, selected, running, onGrab, onPortOut, onPortIn, onRunStep, onAnswer } = props
  const info = kindInfo(node.kind)
  const Icon = ICONS[node.kind] ?? Sparkles
  const runnable = node.kind !== 'note' && node.kind !== 'trigger'
  const sub = subtitle(node, bots)
  return (
    <div className={`wfp-node kind-${node.kind}${selected ? ' selected' : ''}${step ? ` state-${step.state}` : ''}`}
      style={{ transform: `translate(${node.x}px, ${node.y}px)`, width: NODE_W }} data-node={node.id}
      onPointerUp={() => onPortIn(node.id)}>
      <div className="wfp-node-head" onPointerDown={(e) => onGrab(e, node.id)}>
        <span className="wfp-node-icon" aria-hidden="true"><Icon size={15} /></span>
        <span className="wfp-node-title"><b>{info.label}</b>{sub && <small>{sub}</small>}</span>
        {step && <StatePill step={step} />}
        {runnable && <button className="wfp-node-run nodrag" disabled={running} aria-label="Run this step" data-tip="Run this step"
          onPointerDown={(e) => e.stopPropagation()} onClick={() => onRunStep(node.id)}><Play size={12} /></button>}
      </div>
      <div className="wfp-node-body"><Fields {...props} /></div>
      {step && <StepResult node={node} step={step} onAnswer={onAnswer} />}
      {info.ins && <span className="wfp-port in" aria-hidden="true" />}
      {info.outs && !branches(node.kind) && <span className="wfp-port out" onPointerDown={(e) => onPortOut(e, node.id)} />}
      {branches(node.kind) && <>
        <span className="wfp-port out yes" aria-label="Yes" onPointerDown={(e) => onPortOut(e, node.id, 'yes')} />
        <span className="wfp-port out no" aria-label="No" onPointerDown={(e) => onPortOut(e, node.id, 'no')} />
      </>}
    </div>
  )
})
