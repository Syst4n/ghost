/**
 * Long chats come from the PC in pages (hub history_pages.py): a chat opens with its newest turns, and older
 * pages are asked for as the reader scrolls up. Shared by the PC/web app and the iPhone app.
 */
import type { ChatState, Item } from '../types'
import { itemsFromHistory, mergeInterim, prependPage } from './chat'
import { PAGE_ROWS, tailFor } from './chatWindow'

type Call = (method: string, params: Record<string, unknown>, timeoutS?: number) => Promise<any>
type Steps = (since: number) => Promise<{ ts: number; text: string }[]>

/** `session.resume` for the newest part of the chat. A hub from before paging passes `tail` on to Hermes, which
 *  may refuse it: then the whole chat is read as before. */
export async function resumeTail(call: Call, sessionId: string, rawRows?: number): Promise<any> {
  try {
    return await call('session.resume', { session_id: sessionId, tail: tailFor(rawRows) }, 60)
  } catch (e) {
    if (!/invalid|param|unexpected|argument|unknown/i.test(String((e as Error)?.message ?? ''))) throw e
    return await call('session.resume', { session_id: sessionId }, 60)
  }
}

/** What a resume answer says about paging, for the chat state. */
export function pagingOf(snap: any): Pick<ChatState, 'older' | 'rawRows'> {
  const rows = Array.isArray(snap?.messages) ? snap.messages.length : 0
  return { older: typeof snap?.older === 'number' ? snap.older : 0, rawRows: rows }
}

/** Fetch the page before what `chat` has loaded (`keep` stored rows, or all of them) and return the chat with
 *  it on top. Null when there is nothing older or the chat changed meanwhile. */
export type OlderPage = { page: Item[]; older: number; rawRows: number }

export async function withOlderPage(call: Call, steps: Steps, chat: ChatState, keep = PAGE_ROWS): Promise<OlderPage | null> {
  const sessionId = chat.storedId ?? chat.sessionId
  if (!sessionId || !chat.older) return null
  const res = await call('hub.history.older', { session_id: sessionId, before: chat.older, keep }, 60)
  const rows: any[] = Array.isArray(res?.messages) ? res.messages : []
  let page: Item[] = itemsFromHistory(rows)
  const first = page.find((i) => i.ts !== undefined)?.ts
  const loadedFirst = chat.items.find((i) => i.ts !== undefined)?.ts
  if (first !== undefined) {
    const interim = await steps(first - 5).catch(() => [])
    page = mergeInterim(page, interim.filter((s) => loadedFirst === undefined || s.ts < loadedFirst))
  }
  return { older: typeof res?.older === 'number' ? res.older : 0, rawRows: (chat.rawRows ?? 0) + rows.length, page }
}

/** Put a fetched page on top of the chat as it is now (it may have changed while the page loaded). */
export function applyOlderPage(chat: ChatState, got: OlderPage): ChatState {
  return { ...chat, items: prependPage(got.page, chat.items), older: got.older, rawRows: got.rawRows, loadingOlder: false }
}
