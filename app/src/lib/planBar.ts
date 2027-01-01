/** Who used the ChatGPT plan, as colors and bars (Settings > Usage, both apps). */
import type { UsageWindow } from './usage'

/** Your own ChatGPT and Codex sessions, beside the bots: always black, and no bot is (Owner, 1 Jan 2027). */
export const OTHER_SESSIONS = { key: 'other', name: 'Your other ChatGPT sessions', color: '#000000' }
const nearBlack = (hex: string) => /^#[0-9a-f]{6}$/i.test(hex) && [1, 3, 5].every((i) => parseInt(hex.slice(i, i + 2), 16) < 0x30)

export function usagePalette(bots: { profile: string; name: string; color: string; avatarColor?: string | null; chatAccent?: string | null }[]) {
  const used = new Set<string>()
  return Object.fromEntries(bots.map((b, i) => {
    let color = b.chatAccent || b.avatarColor || b.color || '#999999'
    if (used.has(color.toLowerCase()) || nearBlack(color)) color = ['#639FF5','#E67594','#D9A336','#A47DEE','#56BC9A','#EB8153'][i % 6]!
    used.add(color.toLowerCase())
    return [b.profile, { name: b.name, color }]
  }))
}

export function usageSlices(counts: Record<string, number> | undefined, palette: ReturnType<typeof usagePalette>) {
  const rows = Object.entries(counts ?? {}).filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b))
  const total = rows.reduce((n, [, amount]) => n + amount, 0)
  return rows.map(([key, value]) => ({ key, name: palette[key]?.name ?? key, color: palette[key]?.color ?? '#999999', value, share: value / total }))
}

export interface PlanBar { percent: number; total: number; parts: { key: string; name: string; color: string; value: number; width: number; text: string }[] }
const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n)))
/** One bar for a plan window: as long as what is used, in the colors of who used it. The plan only says the percentage: what the hub saw
 *  being used outside (`outsidePercent`) is black, the rest is split by the counted tokens. Nothing known: one plain part. */
export function planBar(w: UsageWindow, palette: ReturnType<typeof usagePalette>): PlanBar {
  const percent = Math.max(0, Math.min(100, Math.round(w.usedPercent ?? 0)))
  const bots = usageSlices(w.botTokens, palette).sort((a, b) => b.value - a.value)
  const other = w.otherTokens ?? 0
  const total = bots.reduce((n, r) => n + r.value, 0) + other
  const outside = Math.min(percent, w.outsidePercent ?? 0)
  const width = (value: number) => (total ? ((percent - outside) * value) / total : 0)
  const black = outside + width(other)
  return { percent, total, parts: [
    ...bots.map(({ key, name, color, value }) => ({ key, name, color, value, width: width(value), text: short(value) })),
    ...(black > 0 ? [{ ...OTHER_SESSIONS, value: other, width: black, text: `~${Math.max(1, Math.round(black))}%` }] : []),
  ] }
}
