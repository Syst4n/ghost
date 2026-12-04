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
  else await copyText(text)
}

export async function copyMessage(text: string) {
  if (isTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('plugin:groove-native|copy', { text })
      return
    } catch { /* use the browser clipboard on other platforms */ }
  }
  await copyText(text)
}

/**
 * Copy text in any browser. The async clipboard only exists on https pages and can refuse; the web app opened over
 * plain http (the PC's LAN address) had no clipboard at all, so Copy did nothing (Owner, 4 Dec 2026). The old
 * selection copy works there.
 */
export async function copyText(text: string) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return
    }
  } catch { /* fall back below */ }
  const box = document.createElement('textarea')
  box.value = text
  box.setAttribute('readonly', '')
  box.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;user-select:text;-webkit-user-select:text'
  document.body.appendChild(box)
  const keep = document.activeElement as HTMLElement | null
  box.select()
  box.setSelectionRange(0, text.length)
  const ok = document.execCommand('copy')
  box.remove()
  keep?.focus?.()
  if (!ok) throw new Error('copy refused')
}
