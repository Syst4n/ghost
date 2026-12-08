/** One model in the composer's model menu. */
export type ModelChoice = { provider: string; model: string; label: string; current?: boolean }
export type ModelGroup = { title: string; items: ModelChoice[] }
export type ModelMenuProps = {
  /** The pill with the model's name (files in the box) instead of the round button. */
  tall: boolean
  name: string
  /** A pick is being saved on the PC: the button shows a small spinner. */
  switching: boolean
  recent: ModelChoice[]
  groups: ModelGroup[]
  onPick: (choice: ModelChoice) => void
  /** The full Model page: every model, Auto/Fast/Deep and thinking. */
  onMore: () => void
}
