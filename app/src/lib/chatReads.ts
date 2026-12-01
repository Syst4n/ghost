import type { Item } from '../types'
import { foldRelays, isSilent } from './chat'

export function latestReply(items: Item[]): number {
  let latest = 0
  for (const item of foldRelays(items)) {
    if ((item.kind === 'incoming' || (item.kind === 'assistant' && !item.streaming)) &&
        (item.text.trim() || (item.kind === 'assistant' && item.image)) && !isSilent(item.text)) {
      latest = Math.max(latest, item.ts ?? 0)
    }
  }
  return latest
}

/** One monotonic read position per bot. Remote receipts leave newer unread replies alone. */
export class ChatReads {
  private through = new Map<string, number>()
  private snapshots = new Map<string, number>()
  private pending = new Map<string, number>()

  constructor(
    private save: (profile: string, through: number) => Promise<{ through: number }>,
    private clear: (profile: string) => void,
  ) {}

  snapshot(profile: string, latest: number) {
    const previous = this.snapshots.get(profile) ?? this.through.get(profile)
    this.snapshots.set(profile, latest)
    return previous
  }

  received(profile: string, ts: number) {
    if (ts <= (this.through.get(profile) ?? 0)) return false
    this.pending.set(profile, Math.max(ts, this.pending.get(profile) ?? 0))
    return true
  }

  receipt(profile: string, through: number) {
    if (through < (this.through.get(profile) ?? 0)) return
    this.through.set(profile, through)
    if (through >= (this.pending.get(profile) ?? 0)) {
      this.pending.delete(profile)
      this.clear(profile)
    }
  }

  async mark(profile: string) {
    const through = this.snapshots.get(profile) ?? 0
    if (through <= (this.through.get(profile) ?? 0)) return
    try {
      const stored = await this.save(profile, through)
      this.receipt(profile, stored.through)
    } catch {
      // An offline read is sent again when this open chat reconnects.
    }
  }

  reset() {
    this.through.clear()
    this.snapshots.clear()
    this.pending.clear()
  }
}
