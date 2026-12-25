import type { ChatState, UserItem } from '@shared/types'

/** Your message that this answer belongs to, for Try again. None while the bot works (a second send would join the
 *  answer in progress), for an old photo (it can't be sent again from here) or when nothing of yours came before. */
export function questionBefore(chat: Pick<ChatState, 'items' | 'status'> | undefined, answerId: string): UserItem | undefined {
  if (!chat || chat.status !== 'idle') return undefined
  const at = chat.items.findIndex((i) => i.id === answerId)
  for (let i = at - 1; i >= 0; i--) {
    const item = chat.items[i]!
    if (item.kind === 'incoming') return undefined
    if (item.kind !== 'user') continue
    if (item.images?.length && !item.attachments?.length) return undefined
    return item.text.trim() || item.attachments?.length ? item : undefined
  }
  return undefined
}
