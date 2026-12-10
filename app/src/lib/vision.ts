import type { ModelProvider } from '../types'

/** Local models whose names say they read pictures. Cloud chat models (GPT, Claude, Gemini, Grok) all do. */
const LOCAL_VISION = /(vision|-vl|vl:|llava|gemma3|gemma4|minicpm-v|moondream|qwen2\.5vl|qwen3-vl|bakllava|pixtral|mistral-small3)/i
const CLOUD_NO_VISION = /(embed|whisper|tts|audio|codex-mini|o1-mini|o3-mini|deepseek-r1|-instruct$)/i

export function seesPictures(provider: string, model: string, known?: Record<string, boolean>): boolean {
  if (known && model in known) return known[model]
  if (provider === 'ollama' || provider === 'llamacpp' || provider === 'custom') return LOCAL_VISION.test(model)
  return !CLOUD_NO_VISION.test(model)
}

export interface ModelChoice { provider: string; model: string; group: string; vision: boolean }

/** Models a new bot can start on: signed-in sources only, the ones that see pictures first in each source. */
export function newBotChoices(providers: ModelProvider[], perSource = 12): ModelChoice[] {
  return providers.filter((p) => p.authenticated && p.models.length).flatMap((p) =>
    p.models
      .map((m) => ({ provider: p.slug, model: m, group: p.name, vision: seesPictures(p.slug, m, p.vision) }))
      .sort((a, b) => Number(b.vision) - Number(a.vision))
      .slice(0, perSource))
}

/** "Same as the default bot" keeps the model the hub copies from the default bot's profile (no model sent). */
export const SAME_AS_STANLY = 'default'
