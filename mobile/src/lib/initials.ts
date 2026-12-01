/** Initials for the profile button ("Sam Lee" → "SL"), same rule as the PC sidebar. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || 'ME'
}
