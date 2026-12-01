/** Which provider groups in a model list are open (PC and iPhone pickers). Each provider folds so a long
 *  catalog (OpenRouter, OpenAI) doesn't bury the rest: the group holding the bot's current model starts open, a
 *  search opens every group that has a hit, and a tap on a group's header opens or closes it. Taps are remembered
 *  while the app runs. */
const toggled = new Map<string, boolean>()

export function groupOpen(slug: string, opts: { current?: string; searching: boolean; onlyOne: boolean }): boolean {
  if (opts.onlyOne) return true
  // An explicit tap always wins, even during a search (Owner, 28 Nov 2026: groups wouldn't collapse while searching).
  const tapped = toggled.get(slug)
  if (tapped !== undefined) return tapped
  if (opts.searching) return true  // otherwise un-tapped groups open during a search so hits are visible
  return slug === opts.current
}

export function toggleGroup(slug: string, open: boolean): void {
  toggled.set(slug, !open)
}
