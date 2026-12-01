import { isTauri } from './hub'

/** Open a web page in the user's own browser. Inside the desktop window a plain window.open does
 *  nothing (sign-in pages for connectors were silently dropped), so the shell's opener is used. */
export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(url)
    return
  }
  window.open(url, '_blank', 'noopener')
}

/** Links in chat open in the browser too. */
export function routeExternalLinks(): void {
  if (!isTauri()) return
  document.addEventListener(
    'click',
    (e) => {
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a) return
      const href = a.getAttribute('href') ?? ''
      if (/^(https?:|mailto:)/i.test(href) || a.target === '_blank') {
        e.preventDefault()
        void openExternal(a.href)
      }
    },
    true,
  )
}
