import type { Bot, ModelProvider } from '../types'

/** Local models whose names say they read pictures. Cloud chat models (GPT, Claude, Gemini, Grok) all do. */
const LOCAL_VISION = /(vision|-vl|vl:|llava|gemma3|gemma4|minicpm-v|moondream|qwen2\.5vl|qwen3-vl|bakllava|pixtral|mistral-small3)/i
const CLOUD_NO_VISION = /(embed|whisper|tts|audio|codex-mini|o1-mini|o3-mini|deepseek-r1|-instruct$)/i

export function seesPictures(provider: string, model: string, known?: Record<string, boolean>): boolean {
  if (known && model in known) return known[model]
  if (provider === 'ollama' || provider === 'llamacpp' || provider === 'custom') return LOCAL_VISION.test(model)
  return !CLOUD_NO_VISION.test(model)
}

export interface ModelChoice { provider: string; model: string; group: string; vision: boolean }

type ModelUser = Pick<Bot, 'model' | 'models'>

/** How many bots run on each model, as "source|model". */
function modelUse(bots: ModelUser[]): Map<string, number> {
  const count = new Map<string, number>()
  for (const b of bots) {
    const refs = b.models?.mode === 'auto' ? [b.models.fast, b.models.deep] : [b.model]
    for (const key of new Set(refs.flatMap((r) => (r?.provider && r.model ? [`${r.provider}|${r.model}`] : [])))) count.set(key, (count.get(key) ?? 0) + 1)
  }
  return count
}

/** Every model a new bot can start on, signed-in sources only (KHA-156: a cut at 12 per source hid gpt-6-luna). The sources and
 *  models the bots already use come first, most used on top, then the ones that see pictures, then the source's own order. */
export function newBotChoices(providers: ModelProvider[], bots: ModelUser[] = []): ModelChoice[] {
  const use = modelUse(bots)
  const used = (c: ModelChoice) => use.get(`${c.provider}|${c.model}`) ?? 0
  return providers.filter((p) => p.authenticated && p.models.length)
    .map((p) => p.models
      .map((m) => ({ provider: p.slug, model: m, group: p.name, vision: seesPictures(p.slug, m, p.vision) }))
      .sort((a, b) => used(b) - used(a) || Number(b.vision) - Number(a.vision)))
    .sort((a, b) => used(b[0]!) - used(a[0]!))
    .flat()
}

/** The first choice, already picked: the hub starts the bot on a fast and a stronger model, or on what the main bot uses. */
export const AUTOMATIC = 'auto'

/** "Same as the default bot" keeps the model the hub copies from the default bot's profile (no model sent). */
export const SAME_AS_STANLY = 'default'

/** What the New bot forms send for a picked option. */
export function startModel(picked: string): { model?: { mode: 'auto' } | { provider: string; model: string } } {
  if (picked === AUTOMATIC) return { model: { mode: 'auto' } }
  if (!picked || picked === SAME_AS_STANLY) return {}
  const [provider = '', ...model] = picked.split('|')
  return { model: { provider, model: model.join('|') } }
}

/** One line under the picker, or '' when there is nothing to say. */
export function modelHint(picked: string, choices: ModelChoice[]): string {
  if (picked === AUTOMATIC) return 'A fast model for quick questions and a stronger one for hard ones, when you have both.'
  if (picked === SAME_AS_STANLY) return 'The main bot\'s model may not read photos. You can change it later on the bot\'s page.'
  const choice = choices.find((c) => `${c.provider}|${c.model}` === picked)
  return choice && !choice.vision ? 'This model can\'t read photos. You can change it later on the bot\'s page.' : ''
}
