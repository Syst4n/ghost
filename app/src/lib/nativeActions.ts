import { isTauri } from './hub'

export interface MenuChoice {
  id: string
  label: string
  icon: string
}

let presentingMenu = false

/** undefined means the caller should show its web fallback. An empty string is dismissal. */
export async function nativeMenu(groups: MenuChoice[][], reactions: string[] = [], anchored = false, preview?: { name: string; text: string }) {
  if (!isTauri()) return undefined
  if (presentingMenu) return ''
  presentingMenu = true
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    return (await invoke<{ action: string }>('plugin:groove-native|present', { request: { groups, reactions, anchored, preview } })).action
  } catch {
    return undefined
  } finally {
    presentingMenu = false
  }
}

/** iPhone app only: 'selection' for toggles and picks, 'light' for a sent message, 'hold' for long-press, 'success' for a finished action. */
export function phoneHaptic(kind: 'hold' | 'selection' | 'light' | 'success' = 'selection') {
  if (!isTauri() || !/iPhone|iPad|iPod/.test(navigator.userAgent)) return
  void import('@tauri-apps/api/core').then(({ invoke }) => invoke('plugin:groove-native|haptic', { kind })).catch(() => {})
}

export async function shareMessage(text: string) {
  if (isTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('plugin:groove-native|share', { text })
      return
    } catch { /* use Web Share where available */ }
  }
  if (navigator.share) await navigator.share({ text })
  else if (navigator.clipboard) await navigator.clipboard.writeText(text)
}

export async function copyMessage(text: string) {
  if (isTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('plugin:groove-native|copy', { text })
      return
    } catch { /* use the browser clipboard on other platforms */ }
  }
  await navigator.clipboard.writeText(text)
}
