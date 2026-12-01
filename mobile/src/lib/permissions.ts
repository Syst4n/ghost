/** How much a bot may do on the PC before asking (Hermes approvals mode), shared by Settings and the bot profile. */
import { ActionSheetIOS, Alert, Platform } from 'react-native'
import { hub } from './hub'
import { haptic } from './haptics'

export type Mode = 'manual' | 'smart' | 'off'
export const MODES: { id: Mode; label: string; detail: string }[] = [
  { id: 'manual', label: 'Ask every time', detail: 'Asks before every action on your PC' },
  { id: 'smart', label: 'Auto-review', detail: 'Asks only before risky actions' },
  { id: 'off', label: 'Never ask', detail: 'Acts on its own' },
]

export async function loadMode(profile: string): Promise<Mode | null> {
  const d = await hub.rest<{ approvals?: { mode: Mode } }>(`/api/abilities?profile=${encodeURIComponent(profile)}`)
  return d.approvals?.mode ?? null
}

/** Show the choices; saves on pick and reports the new mode (or the old one back if saving failed). */
export function pickMode(profile: string, botName: string, current: Mode | null, onChange: (m: Mode) => void) {
  const save = (m: Mode) => {
    onChange(m)
    hub.rest('/api/abilities', { profile, approvals: m }).then(() => haptic('success')).catch((e: Error) => {
      if (current) onChange(current)
      Alert.alert('Not saved', e.message)
    })
  }
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions({
      title: `When ${botName} uses your PC`,
      options: [...MODES.map((m) => `${m.label}${m.id === current ? '  ✓' : ''}`), 'Cancel'],
      cancelButtonIndex: MODES.length,
      userInterfaceStyle: 'dark',
    }, (i) => { if (i < MODES.length) save(MODES[i]!.id) })
  } else {
    save(MODES[(MODES.findIndex((m) => m.id === current) + 1) % MODES.length]!.id)
  }
}
