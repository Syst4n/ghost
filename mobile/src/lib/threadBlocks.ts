import type { BotTask } from '@shared/lib/tasks'

export type Block = { id: string; label: string; tasks: BotTask[]; fold: boolean; accent?: 'warn' | 'live' }

/** Pinned threads leave their own group and sit together at the top, newest first. An archived one stays archived. */
export function withPins(blocks: Block[], pins: ReadonlySet<string>): Block[] {
  if (!pins.size) return blocks
  const pinned: BotTask[] = []
  const rest = blocks.map((b) => {
    if (b.id === 'archived') return b
    pinned.push(...b.tasks.filter((t) => pins.has(t.chatKey)))
    return { ...b, tasks: b.tasks.filter((t) => !pins.has(t.chatKey)) }
  }).filter((b) => b.tasks.length)
  if (!pinned.length) return blocks
  return [{ id: 'pinned', label: 'Pinned', tasks: pinned.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0)), fold: false }, ...rest]
}

export type ListRow =
  | { kind: 'head'; key: string; block: Block; open: boolean }
  | { kind: 'task'; key: string; block: Block; task: BotTask; first: boolean; last: boolean }

/** The groups as one flat list. A thread keeps its key wherever it goes, so it can glide from group to group. */
export function flatRows(blocks: Block[], unfolded: ReadonlySet<string>): ListRow[] {
  return blocks.flatMap((block): ListRow[] => {
    const open = !block.fold || unfolded.has(block.id)
    const head: ListRow = { kind: 'head', key: `head:${block.id}`, block, open }
    if (!open) return [head]
    return [head, ...block.tasks.map((task, i): ListRow => ({ kind: 'task', key: task.chatKey, block, task, first: i === 0, last: i === block.tasks.length - 1 }))]
  })
}
