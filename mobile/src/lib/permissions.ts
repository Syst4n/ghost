/** What a bot may do before asking, picked from iOS's own action sheet. The words are shared with the PC (@shared/lib/permissions). */
import { ActionSheetIOS, Platform } from 'react-native'
import { ACTING, COMPUTER, actingPatch, type Acting, type ComputerMode } from '@shared/lib/permissions'

export const actingLabel = (v: Acting) => ACTING.find((a) => a.value === v)?.label ?? v
export const computerLabel = (v: ComputerMode) => COMPUTER.find((c) => c.value === v)?.label ?? v

function pick<T extends string>(title: string, options: { value: T; label: string; hint: string }[], now: T, done: (v: T) => void) {
  if (Platform.OS !== 'ios') {
    done(options[(options.findIndex((o) => o.value === now) + 1) % options.length]!.value)
    return
  }
  ActionSheetIOS.showActionSheetWithOptions({
    title, message: options.map((o) => `${o.label}: ${o.hint}`).join('\n\n'),
    options: [...options.map((o) => `${o.label}${o.value === now ? '  ✓' : ''}`), 'Cancel'],
    cancelButtonIndex: options.length,
  }, (i) => { const next = options[i]; if (next && next.value !== now) done(next.value) })
}

export const pickActing = (bot: string, now: Acting, save: (patch: Record<string, unknown>) => void) =>
  pick(`${bot}: sending, buying and deleting`, ACTING, now, (v) => save(actingPatch(v, now)))
export const pickComputer = (bot: string, now: ComputerMode, save: (patch: Record<string, unknown>) => void) =>
  pick(`${bot}: commands and computer steps`, COMPUTER, now, (v) => save({ approvals: v }))
