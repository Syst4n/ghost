/**
 * The waiting approvals as app state, one store per app (PC/web here, iPhone through @shared). Each app passes its
 * own hub client and its own way to say something short to Owner.
 */
import { create } from 'zustand'
import { approvalFrom, approvalGone, withApproval, withoutApproval, type ApprovalChoice, type PendingApproval } from './approvals'

interface HubLike {
  rest<T = unknown>(path: string, body?: unknown): Promise<T>
}

export interface ApprovalState {
  list: PendingApproval[]
  /** The answer being sent, per approval id, so its buttons wait. */
  busy: Record<string, ApprovalChoice>
  /** Floating cards Owner swiped away: they stay in their bot's chat, unanswered. */
  hidden: Record<string, true>
  hide: (id: string) => void
  load: () => Promise<void>
  /** Send Owner's answer. True when the hub passed it on (or the request had already ended). */
  decide: (id: string, choice: ApprovalChoice, change?: { identity: string; contact: string }) => Promise<boolean>
  /** Apply a hub message; true when it was about approvals. */
  receive: (msg: { type: string }) => boolean
}

export function createApprovalStore(hub: HubLike, say: (text: string) => void) {
  return create<ApprovalState>((set, get) => ({
    list: [],
    busy: {},
    hidden: {},
    hide: (id) => set({ hidden: { ...get().hidden, [id]: true } }),
    load: async () => {
      try {
        const r = await hub.rest<{ approvals?: unknown[] }>('/api/approvals')
        const list = (r.approvals ?? []).map(approvalFrom).filter((a): a is PendingApproval => a !== null)
        set({ list: list.sort((a, b) => a.ts - b.ts) })
      } catch {
        // An older hub has no list: the cards still arrive live.
      }
    },
    decide: async (id, choice, change) => {
      if (get().busy[id]) return false
      set({ busy: { ...get().busy, [id]: choice } })
      try {
        await hub.rest('/api/approvals/answer', { id, choice, ...(choice === 'change' && change ? change : {}) })
        set({ list: withoutApproval(get().list, id) })
        return true
      } catch (e) {
        const err = e as { message?: string; rpc?: { code?: unknown } }
        if (approvalGone(err.rpc?.code)) {
          set({ list: withoutApproval(get().list, id) })
          say('That request already ended.')
          return true
        }
        say(`Your answer was not sent: ${err.message ?? 'try again'}`)
        return false
      } finally {
        const { [id]: _, ...rest } = get().busy
        set({ busy: rest })
      }
    },
    receive: (message) => {
      const msg = message as { type: string; approval?: unknown; id?: unknown }
      if (msg.type === 'approval') {
        const item = approvalFrom(msg.approval)
        if (item) set({ list: withApproval(get().list, item) })
        return true
      }
      if (msg.type === 'approval-done') {
        set({ list: withoutApproval(get().list, String(msg.id ?? '')) })
        return true
      }
      return false
    },
  }))
}
