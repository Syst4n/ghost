/** A model provider's API key as the hub reports it (Settings on the PC and the iPhone).
 *  The key itself never comes back from the hub: only whether one is saved, and its usage. */
import { keyUsedText } from './usage'
export interface KeyCheck { valid: boolean | null; status?: number; error?: string; usage?: number | null; limit?: number | null; remaining?: number | null; freeTier?: boolean }
export interface ProviderKeyInfo { slug: string; name: string; saved: boolean; connected: boolean | null; check: KeyCheck | null }
export interface ProviderKeySaved { ok: boolean; bots: number; failed: string[]; check: KeyCheck | null; connected: boolean | null; reason?: string | null }

export function keyStatusText(info: ProviderKeyInfo | null): string {
  if (!info) return 'Checking…'
  if (!info.saved) return 'No key saved.'
  const c = info.check
  if (c?.valid === false) return `Saved, but ${info.name} refuses it now (${c.status}). Save a new key.`
  // Same words and money format as Usage and costs (8 Dec 2026: "$2.34" here, "$2.3" elsewhere).
  const used = c?.usage != null ? `${keyUsedText({ usage: c.usage, limit: c.limit ?? null })}${c.limit == null ? ', no credit limit set' : ''}` : ''
  const state = info.connected === false ? 'Saved, but Hermes doesn’t show it as connected yet' : 'Connected'
  return [state, used].filter(Boolean).join(' · ') + '.'
}

export function keySavedText(name: string, r: ProviderKeySaved, removed: boolean): string {
  if (!r.bots && r.failed.length) return `${removed ? 'Not removed' : 'Not saved'}: Hermes refused it on every bot (${r.reason || 'no reason given'}).`
  const failed = r.failed.length ? ` Not saved for ${r.failed.join(', ')} (${r.reason || 'that bot isn’t connected; try again later'}).` : ''
  if (removed) return `Key removed from ${r.bots} bot${r.bots === 1 ? '' : 's'}.${failed}`
  const offline = r.check?.valid == null ? ` ${name} couldn’t be reached to check it, so it was saved unchecked.` : ''
  return `Saved for ${r.bots} bot${r.bots === 1 ? '' : 's'}. Pick ${name} models on each bot’s Model page.${offline}${failed}`
}
