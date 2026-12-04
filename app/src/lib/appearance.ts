export type ColorScheme = 'dark' | 'light'
export type AppearancePreference = ColorScheme | 'system'

export const appearanceKey = 'ghost.appearance'
export const appearanceOptions: { id: AppearancePreference; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
]

// Preserve the existing appearance on first launch and when storage is unavailable.
export function preferenceOf(value: unknown): AppearancePreference {
  return value === 'system' || value === 'light' ? value : 'dark'
}

export function resolveAppearance(choice: AppearancePreference, system: unknown): ColorScheme {
  return choice === 'system' ? (system === 'light' ? 'light' : 'dark') : choice
}

/** Async device preferences may finish out of order when the picker is tapped quickly. */
export function storedPreference(read: () => Promise<string | null>, write: (value: AppearancePreference) => Promise<void>) {
  let pending = Promise.resolve()
  return {
    async load() {
      try { return preferenceOf(await read()) } catch { return preferenceOf(null) }
    },
    save(value: AppearancePreference) {
      pending = pending.then(() => write(value)).catch(() => { /* session only */ })
      return pending
    },
  }
}
