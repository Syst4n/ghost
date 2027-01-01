/** A bot's model panel (1 Jan 2027, after Owner's reference picture): how hard it thinks as a slider, the model, faster answers and a reset;
 *  beside it how it picks a model and the backup model. Pages slide, also with a swipe. */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Brain, Check, ChevronDown, ChevronLeft, ChevronRight, Cloud, Cpu, Image as Picture, RotateCcw, Wand2, Zap } from 'lucide-react'
import { useGroove } from '../lib/store'
import type { Bot, ModelPolicy, ModelRef, ModelTier, RouteMode, ThinkingLevel } from '../types'
import { USUAL_BACKUP, backupLine, modelPrice, prettyModel } from '../lib/models'
import { THINKING_LEVELS, stopOf, stopsFor, thinkingLevel } from '../lib/thinking'
import { groupOpen, toggleGroup } from '../lib/modelGroups'
import { seesPictures } from '../lib/vision'
import { computerWord } from '../lib/hub'

const MODES: { id: RouteMode; label: string; hint: string; icon: typeof Zap }[] = [
  { id: 'single', label: 'One model', hint: 'Every message uses the same model', icon: Cpu },
  { id: 'auto', label: 'Auto', hint: 'Fast model for quick questions, deep model for hard ones', icon: Wand2 },
  { id: 'fast', label: 'Fast', hint: 'Always the fast model', icon: Zap },
  { id: 'deep', label: 'Deep', hint: 'Always the deep model', icon: Brain },
]
const PAGES = [{ id: 'think', label: 'Thinking' }, { id: 'choose', label: 'Choosing' }, { id: 'backup', label: 'Backup' }] as const
type Page = (typeof PAGES)[number]['id']
type Slot = 'fast' | 'deep' | 'backup'

export function providerLabel(slug: string): string {
  const p = useGroove.getState().models.find((m) => m.slug === slug)
  if (p) return p.name
  if (slug === 'custom' || slug === 'llamacpp') return `llama.cpp (this ${computerWord()})`
  return slug || 'Not set'
}

function ModelList({ value, hide, onPick }: { value?: ModelRef; hide?: string; onPick: (ref: ModelRef) => void }) {
  const providers = useGroove((s) => s.models)
  const [filter, setFilter] = useState('')
  const [, redraw] = useState(0)
  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return providers.filter((p) => p.slug !== hide)
      .map((p) => ({ ...p, models: p.models.filter((m) => !q || m.toLowerCase().includes(q) || prettyModel(m).toLowerCase().includes(q) || p.name.toLowerCase().includes(q)) }))
      .filter((p) => p.models.length)
  }, [providers, filter, hide])
  return (
    <>
      <input className="field model-filter" placeholder="Find a model" aria-label="Find a model" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div className="model-scroll scroll">
        {groups.map((p) => {
          const shown = groupOpen(p.slug, { current: value?.provider, searching: !!filter.trim(), onlyOne: groups.length === 1 })
          return (
            <div key={p.slug} className="model-group">
              <button className="model-group-head" aria-expanded={shown} onClick={() => (toggleGroup(p.slug, shown), redraw((n) => n + 1))}>
                {shown ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                {p.kind === 'local' ? <Cpu size={12} /> : <Cloud size={12} />}
                <span>{p.name}</span>
                <span className="model-count">{p.models.length}</span>
                {!p.authenticated && <span className="model-tag">not signed in</span>}
              </button>
              {shown && p.models.slice(0, 200).map((m) => {
                const on = value?.provider === p.slug && value.model === m
                return (
                  <button key={m} className={`model-item${on ? ' on' : ''}`} title={m} onClick={() => onPick({ provider: p.slug, model: m })}>
                    <span>{prettyModel(m)}{p.kind === 'cloud' && <small className="model-price">{modelPrice(p, m)}</small>}</span>
                    {seesPictures(p.slug, m, p.vision) && <Picture size={12} className="model-sees" aria-label="Sees pictures" />}
                    {on && <Check size={13} />}
                  </button>
                )
              })}
            </div>
          )
        })}
        {!groups.length && <div className="empty-note">No models found. Start Ollama or llama.cpp, or sign in to a provider in Settings.</div>}
      </div>
    </>
  )
}

/** The pages lie over each other and the panel takes the height of the one that is coming, once. With both in the normal flow the panel
 *  grew by the page that leaves and shrank again (Owner, 1 Jan 2027: "like it's opening something else then closing it"). */
function Stage({ page, children }: { page: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const first = useRef(true)
  useLayoutEffect(() => {
    const el = box.current
    const now = el && [...el.children].find((c) => (c as HTMLElement).dataset.page === page) as HTMLElement | undefined
    if (!el || !now) return
    const fit = () => { el.style.height = `${now.offsetHeight}px` }
    if (first.current) { el.style.transition = 'none'; fit(); void el.offsetHeight; el.style.transition = ''; first.current = false } else fit()
    const watch = new ResizeObserver(fit)
    watch.observe(now)
    return () => watch.disconnect()
  }, [page])
  return <div ref={box} className="model-stage">{children}</div>
}

export function ModelPicker({ bot }: { bot: Bot }) {
  const { setModels, setThinking, setQuick, say } = useGroove.getState()
  const still = useReducedMotion()
  const [saving, setSaving] = useState(false)
  const [page, setPage] = useState<Page>('think')
  const [list, setList] = useState<Slot | null>(null)  // the slot whose model is being chosen
  const [way, setWay] = useState(1)
  const policy: ModelPolicy = bot.models?.mode ? bot.models : { mode: 'single' }
  const current: ModelRef = { provider: bot.model?.provider, model: bot.model?.model }
  const fast = policy.fast ?? current
  const deep = policy.deep ?? current
  const routed = policy.mode !== 'single'
  const [picked, setPicked] = useState<ModelTier>(policy.mode === 'deep' ? 'deep' : 'fast')
  const tier: ModelTier | undefined = routed ? picked : undefined
  const shown = tier === 'deep' ? deep : fast

  const save = async (work: () => Promise<unknown>, what: string) => {
    if (saving) return
    setSaving(true)
    try { await work() } catch (e) { say(`${what} not changed: ${(e as Error).message}`) } finally { setSaving(false) }
  }
  const apply = (next: ModelPolicy) => save(() => setModels(bot.profile, { backup: policy.backup, ...next }), 'Model')
  const go = (next: Page) => {
    setWay(PAGES.findIndex((p) => p.id === next) > PAGES.findIndex((p) => p.id === page) ? 1 : -1)
    setList(null)
    setPage(next)
  }
  const openList = (slot: Slot) => { setWay(1); setList(slot) }
  const closeList = () => { setWay(-1); setList(null) }
  const pick = (ref: ModelRef) => {
    const slot = list
    closeList()
    if (slot === 'backup') void apply({ ...policy, mode: policy.mode, fast, deep, backup: ref })
    else if (!routed) void apply({ mode: 'single', fast: ref, deep: ref })
    else void apply(slot === 'deep' ? { ...policy, fast, deep: ref } : { ...policy, fast: ref, deep })
  }
  // A sideways swipe on a trackpad turns one page; the pause keeps one swipe from turning two.
  const wheelAt = useRef(0)
  const wheel = (e: React.WheelEvent) => {
    if (list || Math.abs(e.deltaX) < 24 || Math.abs(e.deltaX) < Math.abs(e.deltaY) * 1.5 || Date.now() - wheelAt.current < 450) return
    wheelAt.current = Date.now()
    turn(e.deltaX > 0 ? 1 : -1)
  }
  const turn = (step: number) => {
    const next = PAGES[PAGES.findIndex((p) => p.id === page) + step]
    if (next) go(next.id)
  }
  const slide = still ? {} : { initial: { x: way * 28, opacity: 0 }, animate: { x: 0, opacity: 1 }, exit: { x: way * -28, opacity: 0 } }

  const at = list ? `list-${list}` : page
  return (
    <div className="card model-card model-panel" aria-busy={saving} onWheel={wheel}>
      {!list && (
        <div className="model-pages" role="tablist" aria-label="Model settings">
          {PAGES.map((p) => <button key={p.id} role="tab" aria-selected={page === p.id} className={page === p.id ? 'on' : ''} onClick={() => go(p.id)}>{p.label}</button>)}
        </div>
      )}
      <Stage page={at}>
      <AnimatePresence initial={false}>
        <motion.div key={at} data-page={at} {...slide} transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }} className="model-page"
          drag={list || still ? false : 'x'} dragSnapToOrigin dragElastic={0.18} dragConstraints={{ left: 0, right: 0 }} dragDirectionLock
          onDragEnd={(_e, info) => { if (Math.abs(info.offset.x) > 50) turn(info.offset.x < 0 ? 1 : -1) }}>
          {list ? (
            <>
              <button className="model-back" onClick={closeList}><ChevronLeft size={16} /> {list === 'backup' ? 'Backup model' : routed ? (list === 'deep' ? 'Deep model' : 'Fast model') : 'Model'}</button>
              <ModelList value={list === 'backup' ? policy.backup ?? USUAL_BACKUP : list === 'deep' ? deep : fast} hide={list === 'backup' ? 'openai-codex' : undefined} onPick={pick} />
            </>
          ) : page === 'think' ? (
            <>
              {routed && (
                <div className="model-tiers" role="radiogroup" aria-label="Which model">
                  {(['fast', 'deep'] as const).map((t) => (
                    <button key={t} role="radio" aria-checked={picked === t} className={picked === t ? 'on' : ''} onClick={() => setPicked(t)}>{t === 'fast' ? <Zap size={13} /> : <Brain size={13} />} {t === 'fast' ? 'Fast' : 'Deep'}</button>
                  ))}
                </div>
              )}
              <ThinkingSlider key={`${bot.profile}|${tier}`} bot={bot} tier={tier} model={shown} onModel={() => openList(tier ?? 'fast')}
                onLevel={(level) => void setThinking(bot.profile, level, tier).catch((e) => say(`Thinking not changed: ${(e as Error).message}`))}
                onQuick={() => void setQuick(bot.profile, !bot.quick).catch((e) => say(`Faster answers not changed: ${(e as Error).message}`))} />
            </>
          ) : page === 'choose' ? (
            <div className="model-modes" role="radiogroup" aria-label="How it picks a model">
              {MODES.map((m) => (
                <button key={m.id} role="radio" aria-checked={policy.mode === m.id} className={`model-mode${policy.mode === m.id ? ' on' : ''}`}
                  onClick={() => policy.mode !== m.id && fast.model && void apply({ mode: m.id, fast, deep: m.id === 'single' ? fast : deep })}>
                  <m.icon size={16} /><span><strong>{m.label}</strong><small>{m.hint}</small></span>{policy.mode === m.id && <Check size={15} />}
                </button>
              ))}
              {routed && (['fast', 'deep'] as const).map((t) => (
                <button key={t} className="model-pickrow" onClick={() => openList(t)}><span>{t === 'fast' ? 'Fast model' : 'Deep model'}</span><em>{prettyModel((t === 'fast' ? fast : deep).model)}</em><ChevronRight size={15} /></button>
              ))}
            </div>
          ) : (
            <div className="model-backup">
              <p className="model-foot">Answers while your ChatGPT plan is used up, and only then. The bot says so above its answer. A paid model costs money.</p>
              <button className="model-pickrow" onClick={() => openList('backup')}><span>Backup model</span><em>{backupLine(policy.backup)}</em><ChevronRight size={15} /></button>
              <div className="model-backup-quick">
                <button className="pill-btn sm" disabled={!policy.backup} onClick={() => void apply({ ...policy, fast, deep, backup: null })}>Use the usual one</button>
                <button className="pill-btn sm" disabled={policy.backup?.provider === 'none'} onClick={() => void apply({ ...policy, fast, deep, backup: { provider: 'none', model: '' } })}>No backup</button>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
      </Stage>
    </div>
  )
}

/** The level in big letters, the slider, the model's name, the lightning and the reset. The knob goes with the pointer and settles on the
 *  nearest stop when you let go; saving happens behind it. */
function ThinkingSlider({ bot, tier, model, onModel, onLevel, onQuick }: {
  bot: Bot; tier?: ModelTier; model: ModelRef; onModel: () => void; onLevel: (level: ThinkingLevel) => void; onQuick: () => void
}) {
  const providers = useGroove((s) => s.models)
  const stops = stopsFor(providers, model)
  const last = stops.length - 1
  const level = thinkingLevel(bot, tier)
  const [drag, setDrag] = useState<number | null>(null)  // where the knob is while the pointer holds it, 0 to 1
  const [loose, setLoose] = useState(false)  // it has moved: follow without easing
  const auto = drag === null && (level === 'auto' || stopOf(level, stops) < 0)
  const at = drag !== null ? Math.round(drag * last) : auto ? 2 : stopOf(level, stops)
  const info = auto ? THINKING_LEVELS.find((l) => l.id === level) : stops[at]
  const place = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(1, (e.clientX - r.left - 18) / Math.max(1, r.width - 36)))
  }
  const set = (stop: number) => { if (stops[stop]!.id !== level) onLevel(stops[stop]!.id) }
  const end = (e: React.PointerEvent, kept: boolean) => {
    if (drag === null) return
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    setDrag(null)
    setLoose(false)
    if (kept) set(at)
  }
  const price = modelPrice(providers.find((p) => p.slug === model.provider), model.model ?? '')
  return (
    <div className="think">
      <div className="think-head">
        <div>
          <strong aria-live="polite">{info?.label ?? 'Model default'}</strong>
          <button className="think-model" onClick={onModel} title={model.model} aria-label={`Model: ${prettyModel(model.model)}. Change`}>{prettyModel(model.model)} <ChevronRight size={15} /></button>
        </div>
        <button className={`think-icon${bot.quick ? ' on' : ''}`} aria-pressed={!!bot.quick} onClick={onQuick} title="Faster answers. Uses more of your plan." aria-label="Faster answers"><Zap size={17} fill={bot.quick ? 'currentColor' : 'none'} /></button>
        <button className="think-icon" disabled={level === 'auto'} onClick={() => onLevel('auto')} title="Back to Auto: a level for each message" aria-label="Back to automatic thinking"><RotateCcw size={16} /></button>
      </div>
      <div className={`think-slider${auto ? ' auto' : ''}${loose ? ' loose' : ''}`} style={{ ['--at' as string]: loose && drag !== null ? drag : at / last }}
        // In the capture phase and no further: the page around it would take the press as the start of a swipe.
        onPointerDownCapture={(e) => { e.stopPropagation(); if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.querySelector('input')?.focus({ preventScroll: true }); e.preventDefault(); setDrag(place(e)) }}
        onPointerMove={(e) => { if (drag === null) return; const to = place(e); if (loose || Math.abs(to - drag) > 0.012) { setLoose(true); setDrag(to) } }}
        onPointerUp={(e) => end(e, true)} onPointerCancel={(e) => end(e, false)}>
        <span className="think-track"><span className="think-fill" />{stops.map((l, i) => <i key={l.id} className={i <= at ? 'in' : ''} style={{ left: `calc(18px + ${i / last} * (100% - 36px))` }} />)}</span>
        <span className="think-knob" />
        <input type="range" min={0} max={last} step={1} value={at} aria-label="Thinking" aria-valuetext={info?.label ?? 'Model default'} onChange={(e) => set(Number(e.target.value))} />
      </div>
      <div className="think-ends"><span>Faster</span><span>Smarter</span></div>
      <div className="model-foot">{info?.hint ?? "The model's own default. Move the slider to set a level."}{bot.quick ? ' Faster answers are on, for models that have them.' : ''}{price ? ` ${price}.` : ''}</div>
    </div>
  )
}
