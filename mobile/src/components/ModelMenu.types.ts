import type { Bot, ModelPolicy, ModelTier } from '@shared/types'

/** One model in the composer's model panel. */
export type ModelChoice = { provider: string; model: string; label: string; current?: boolean }
export type ModelGroup = { title: string; items: ModelChoice[] }
export type ModelMenuProps = {
  bot: Bot
  /** The pill with the model's name (files in the box) instead of the round button. */
  tall: boolean
  name: string
  /** A pick is being saved on the PC: the button shows a small spinner. */
  switching: boolean
  /** The models for a tier (a bot with a fast and a deep one) or for the bot's only one. */
  choices: (tier?: ModelTier) => { recent: ModelChoice[]; groups: ModelGroup[] }
  onPick: (choice: ModelChoice, tier?: ModelTier) => void
  /** One model, the fast one, the deep one, or both. */
  onPolicy: (next: ModelPolicy) => void
  /** The full Model page: every model, Auto/Fast/Deep, backup. */
  onMore: () => void
}
