/** How hard a bot thinks before answering (PC and iPhone). The hub saves it per bot; models that can't think ignore it. */
import type { Bot, ModelTier, ThinkingLevel } from '../types'

export const THINKING_LEVELS: { id: ThinkingLevel; label: string; hint: string }[] = [
  { id: 'auto', label: 'Auto', hint: 'Picks for each message: none for small talk, more for hard tasks. Routines keep the saved level.' },
  { id: 'off', label: 'Off', hint: 'Answers straight away. Cheapest and fastest.' },
  { id: 'low', label: 'Low', hint: 'A little thinking for everyday tasks.' },
  { id: 'medium', label: 'Medium', hint: 'Balanced. Most models use this by default.' },
  { id: 'high', label: 'High', hint: 'Thinks longest for hard problems. Slower and uses more of your plan.' },
]

export function thinkingLevel(bot: Bot, tier?: ModelTier): ThinkingLevel | undefined {
  const saved = (tier && bot.tierThinking?.[tier]) || bot.thinking
  return THINKING_LEVELS.find(({ id }) => id === saved)?.id
}
