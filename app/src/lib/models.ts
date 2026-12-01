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
