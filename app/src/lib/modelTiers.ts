/** Which of a bot's models answer: its one model, the fast one, the deep one, or both with the hub picking for each message. */
import type { ModelPolicy, ModelRef, ModelTier } from '../types'

export const tiersOn = (policy: ModelPolicy): ModelTier[] =>
  policy.mode === 'auto' ? ['fast', 'deep'] : policy.mode === 'fast' || policy.mode === 'deep' ? [policy.mode] : []

/** The model a tier has, or the bot's only one while none was picked for it. */
export const tierModel = (policy: ModelPolicy, now: ModelRef, tier?: ModelTier): ModelRef => (tier && policy[tier]?.model ? policy[tier]! : now)

/** The policy with these tiers on; none = one model. Both models are always filled in, and switching back later finds them again. */
export function withTiers(policy: ModelPolicy, now: ModelRef, on: ModelTier[]): ModelPolicy {
  const mode = on.includes('fast') ? (on.includes('deep') ? 'auto' : 'fast') : on.includes('deep') ? 'deep' : 'single'
  return { ...policy, mode, fast: policy.mode === 'single' ? now : tierModel(policy, now, 'fast'), deep: tierModel(policy, now, 'deep') }
}

/** A tier's button: on or off, the other one stays as it is. */
export const toggleTier = (policy: ModelPolicy, now: ModelRef, tier: ModelTier): ModelPolicy => {
  const on = tiersOn(policy)
  return withTiers(policy, now, on.includes(tier) ? on.filter((t) => t !== tier) : [...on, tier])
}
