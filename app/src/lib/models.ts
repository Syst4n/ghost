/** A model name short enough for the composer's model button (PC and iPhone):
 *  "qwen2.5:14b-instruct-q4_K_M" -> "qwen2.5:14b", "anthropic/claude-x" -> "claude-x". */
export function shortModel(model?: string): string {
  if (!model) return 'Model'
  const name = model.split('/').pop() ?? model
  return name.replace(/-(instruct|chat)(-[\w.]+)?$/i, '').replace(/-q\d\w*$/i, '').slice(0, 22)
}


export function modelPrice(provider: import('../types').ModelProvider | undefined, model: string): string | undefined {
  if (!provider || provider.kind === 'local') return
  if (provider.slug === 'openai-codex') return 'Subscription'
  const price = provider.prices?.[model]
  if (!price) return 'Price unavailable'
  const usd = (amount: number) => '$' + amount.toLocaleString('en-US', { maximumSignificantDigits: 5 })
  return usd(price.input) + ' in / ' + usd(price.output) + ' out per 1M'
}

/** A model id as a name: "gpt-6.2-sol" -> "GPT-6.2 Sol", "anthropic/claude-sonnet-5-5" -> "Claude Sonnet 5.5". */
export function prettyModel(model?: string): string {
  if (!model) return 'Choose a model'
  const name = (model.split('/').pop() ?? model).replace(/(\d)-(?=\d(?!\d))/g, '$1.')
  const words = name.split('-').filter(Boolean).map((w) => (/^(gpt|glm)$/i.test(w) ? w.toUpperCase() : /^[a-z]/.test(w) && !w.includes(':') ? w[0]!.toUpperCase() + w.slice(1) : w))
  return words.join(' ').replace(/^(GPT|GLM) (?=\d)/, '$1-')
}

/** The hub's usual stand-in while the ChatGPT plan is used up (hub/groove_hub/backup_model.py MODEL). */
export const USUAL_BACKUP = { provider: 'openrouter', model: 'openai/gpt-6-luna' }
/** What the panel says about a bot's backup model. */
export function backupLine(backup: import('../types').ModelRef | null | undefined): string {
  if (backup?.provider === 'none') return 'No backup: the bot waits until your plan is back'
  return prettyModel(backup?.model || USUAL_BACKUP.model)
}
