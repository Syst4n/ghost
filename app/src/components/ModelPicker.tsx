import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Brain, Check, ChevronDown, ChevronRight, Cloud, Cpu, Image as Picture, Wand2, Zap } from 'lucide-react'
import { useGroove } from '../lib/store'
import type { Bot, ModelPolicy, ModelRef, ModelTier, RouteMode, ThinkingLevel } from '../types'
import { modelPrice } from '../lib/models'
import { THINKING_LEVELS, thinkingLevel } from '../lib/thinking'
import { groupOpen, toggleGroup } from '../lib/modelGroups'
import { seesPictures } from '../lib/vision'
import { computerWord } from '../lib/hub'

const MODES: { id: RouteMode; label: string; hint: string; icon: typeof Zap }[] = [
  { id: 'single', label: 'One model', hint: 'Every message uses the same model', icon: Cpu },
  { id: 'auto', label: 'Auto', hint: 'Fast model for quick questions, deep model for hard ones', icon: Wand2 },
  { id: 'fast', label: 'Fast', hint: 'Always the fast model', icon: Zap },
  { id: 'deep', label: 'Deep', hint: 'Always the deep model', icon: Brain },
]

export function providerLabel(slug: string): string {
  const p = useGroove.getState().models.find((m) => m.slug === slug)
  if (p) return p.name
  if (slug === 'custom' || slug === 'llamacpp') return `llama.cpp (this ${computerWord()})`
  return slug || 'Not set'
}

function ModelSelect({ label, value, onPick }: { label: string; value?: ModelRef; onPick: (ref: ModelRef) => void }) {
  const providers = useGroove((s) => s.models)
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [, redraw] = useState(0)
  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return providers
      .map((p) => ({ ...p, models: p.models.filter((m) => !q || m.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)) }))
      .filter((p) => p.models.length)
  }, [providers, filter])
  const selectedPrice = value && modelPrice(providers.find((p) => p.slug === value.provider), value.model)
  return (
    <div className="model-select">
      <button className="model-row" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="model-row-label">{label}</span>
        <span className="model-row-value">
          <span className="model-name">{value?.model || 'Choose'}</span>
          <ChevronDown size={13} style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform 150ms' }} />
        </span>
      </button>
      {selectedPrice && <div className="model-foot">{selectedPrice}</div>}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="model-list" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: [0.2, 0, 0, 1] }}>
            <input className="field model-filter" placeholder="Filter models" value={filter} onChange={(e) => setFilter(e.target.value)} />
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
                      <button key={m} className={`model-item${on ? ' on' : ''}`} onClick={() => (onPick({ provider: p.slug, model: m }), setOpen(false))}>
                        <span>{m}{p.kind === 'cloud' && <small className="model-price">{modelPrice(p, m)}</small>}</span>
                        {seesPictures(p.slug, m, p.vision) && <Picture size={12} className="model-sees" aria-label="Sees pictures" />}
                        {on && <Check size={13} />}
                      </button>
                    )
                  })}
                </div>
                )
              })}
              {!groups.length && <div className="empty-note">No models found. Start Ollama or llama.cpp, or sign in to a provider in Hermes.</div>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Per-bot model policy: which model answers, and whether Ghost Bot routes between a fast and a deep one. */
export function ModelPicker({ bot }: { bot: Bot }) {
  const setModels = useGroove((s) => s.setModels)
  const say = useGroove((s) => s.say)
  const [saving, setSaving] = useState(false)
  const policy: ModelPolicy = bot.models?.mode ? bot.models : { mode: 'single' }
  const current: ModelRef = { provider: bot.model?.provider, model: bot.model?.model }
  const fast = policy.fast ?? current
  const deep = policy.deep ?? current

  const apply = async (next: ModelPolicy) => {
    setSaving(true)
    try {
      await setModels(bot.profile, next)
    } catch (e) {
      say(`Model not changed: ${(e as Error).message}`)
    } finally {
      setSaving(false)
    }
  }
  const routed = policy.mode !== 'single'

  return (
    <div className={`card model-card${saving ? ' saving' : ''}`}>
      <div className="mode-tabs" role="tablist">
        {MODES.map((m) => (
          <button key={m.id} role="tab" aria-selected={policy.mode === m.id} className={`mode-tab${policy.mode === m.id ? ' on' : ''}`} aria-label={m.hint}
            onClick={() => policy.mode !== m.id && fast.model && void apply({ mode: m.id, fast, deep: m.id === 'single' ? fast : deep })}>
            <m.icon size={13} />
            <span>{m.label}</span>
          </button>
        ))}
      </div>
      {routed ? (
        <>
          <div className="model-tier">
            <ModelSelect label="Fast model" value={fast} onPick={(ref) => void apply({ ...policy, fast: ref, deep })} />
            <ThinkingPicker bot={bot} tier="fast" />
          </div>
          <div className="model-tier">
            <ModelSelect label="Deep model" value={deep} onPick={(ref) => void apply({ ...policy, fast, deep: ref })} />
            <ThinkingPicker bot={bot} tier="deep" />
          </div>
        </>
      ) : (
        <ModelSelect label="Model" value={fast} onPick={(ref) => void apply({ mode: 'single', fast: ref, deep: ref })} />
      )}
      <div className="model-foot">{routed ? MODES.find((m) => m.id === policy.mode)?.hint : providerLabel(fast.provider)}</div>
      {!routed && <ThinkingPicker bot={bot} />}
    </div>
  )
}


/** How hard this bot thinks before answering. Models that can't think ignore it. */
function ThinkingPicker({ bot, tier }: { bot: Bot; tier?: ModelTier }) {
  const setThinking = useGroove((s) => s.setThinking)
  const say = useGroove((s) => s.say)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const level = thinkingLevel(bot, tier)
  const pick = async (id: ThinkingLevel) => {
    if (saving || id === level && (!tier || bot.tierThinking?.[tier])) return
    setSaving(true)
    try {
      const where = await setThinking(bot.profile, id, tier)
      setNote(where ? `Saved for ${where}. Applies from the next message.` : '')
    } catch (e) {
      say(`Thinking not changed: ${(e as Error).message}`)
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="thinking-row">
      <div className="thinking-head"><Brain size={13} /><span>Thinking</span></div>
      <div className="mode-tabs" role="radiogroup" aria-label={tier === 'fast' ? 'Fast thinking' : tier === 'deep' ? 'Deep thinking' : 'Thinking'}>
        {THINKING_LEVELS.map((t) => (
          <button key={t.id} role="radio" aria-checked={level === t.id} className={`mode-tab${level === t.id ? ' on' : ''}`} disabled={saving}
            onClick={() => void pick(t.id)}>
            <span>{t.label}</span>
          </button>
        ))}
      </div>
      <div className="model-foot">{note || (THINKING_LEVELS.find((t) => t.id === level)?.hint ?? "The model's own default. Pick a level to set it.")}</div>
    </div>
  )
}
