/**
 * Which brand mark goes with a model provider or a model (KHA-84): the step pickers show the provider's logo on its
 * group and each model's maker on the model (so an OpenRouter or Nous model of OpenAI's shows OpenAI's mark).
 * No React in here; the marks themselves are in providerLogoData.ts.
 */

/** Hermes provider slugs (and media provider ids) -> mark. Checked in order; the first that matches wins. */
const BY_PROVIDER: [RegExp, string][] = [
  [/anthropic|claude/, 'anthropic'],
  [/openai|codex|chatgpt/, 'openai'],
  [/gemini|google|vertex/, 'gemini'],
  [/^xai|grok/, 'xai'],
  [/openrouter/, 'openrouter'],
  [/nous/, 'nous'],
  [/ollama/, 'ollama'],
  [/lmstudio|lm-studio/, 'lmstudio'],
  [/mistral/, 'mistral'],
  [/deepseek/, 'deepseek'],
  [/^zai|zhipu|glm/, 'zai'],
  [/moonshot|kimi/, 'moonshot'],
  [/minimax/, 'minimax'],
  [/qwen|alibaba|dashscope/, 'qwen'],
  [/groq/, 'groq'],
  [/together/, 'together'],
  [/fireworks/, 'fireworks'],
  [/huggingface|^hf/, 'huggingface'],
  [/perplexity/, 'perplexity'],
  [/copilot/, 'copilot'],
  [/bedrock/, 'bedrock'],
  [/azure/, 'azure'],
  [/^fal/, 'fal'],
  [/replicate/, 'replicate'],
  [/bfl|black-?forest|flux/, 'bfl'],
  [/ideogram/, 'ideogram'],
  [/recraft/, 'recraft'],
  [/runway/, 'runway'],
  [/luma/, 'luma'],
  [/kling/, 'kling'],
  [/stability/, 'stability'],
  [/cohere/, 'cohere'],
]

/** Model names -> their maker. */
const BY_MODEL: [RegExp, string][] = [
  [/claude/, 'anthropic'],
  [/gpt|^o\d|\/o\d|dall-?e|sora|codex|chatgpt/, 'openai'],
  [/gemini|gemma|imagen|veo|nano-?banana/, 'gemini'],
  [/grok/, 'xai'],
  [/hermes|nous/, 'nous'],
  [/llama/, 'meta'],
  [/qwen|qwq/, 'qwen'],
  [/mistral|mixtral|codestral|magistral|devstral/, 'mistral'],
  [/deepseek/, 'deepseek'],
  [/glm/, 'zai'],
  [/kimi|moonshot/, 'moonshot'],
  [/minimax/, 'minimax'],
  [/flux/, 'bfl'],
  [/command-?r|cohere/, 'cohere'],
  [/sonar/, 'perplexity'],
]

function match(table: [RegExp, string][], text: string): string | undefined {
  const t = text.toLowerCase()
  return table.find(([re]) => re.test(t))?.[1]
}

/** The mark for a provider (its group in a picker). */
export const providerBrand = (provider = ''): string | undefined => match(BY_PROVIDER, provider)

/** The mark for one model: its maker when the name says, else its provider's. */
export function modelBrand(provider = '', model = ''): string | undefined {
  const vendor = model.includes('/') ? match(BY_PROVIDER, model.split('/')[0]!) ?? match(BY_MODEL, model.split('/')[0]!) : undefined
  return vendor ?? match(BY_MODEL, model) ?? providerBrand(provider)
}

/** A short name for a model in a small button: "openai/gpt-5.5" -> "gpt-5.5". */
export const shortModelName = (model = '') => model.split('/').pop() || model
