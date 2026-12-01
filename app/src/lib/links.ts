/** Web links in bot replies. Shared by desktop and phone, so both decide the same way what is a link and what becomes a card. */

export function webUrl(href: string): URL | null {
  try {
    const url = new URL(href)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

/** Only a stand-alone URL is promoted to a full card. Lists keep their inline links. */
export function standaloneLink(text: string): { href: string; label?: string } | null {
  const trimmed = text.trim()
  const named = /^\[([^\]\r\n]+)\]\((https?:\/\/[^\s]+)\)$/i.exec(trimmed)
  const raw = /^<?(https?:\/\/[^\s<>]+)>?$/i.exec(trimmed)
  const href = named?.[2] ?? raw?.[1]
  return href && webUrl(href) ? { href, label: named?.[1] } : null
}

/** "https://shop.example.com" for any http(s) link, without relying on a full URL parser (React Native's is partial). */
export function originOf(href: string): string | null {
  const m = /^(https?:\/\/[^/?#\s@]+)/i.exec(href)
  return m ? m[1]!.toLowerCase() : null
}

/** "example.com" for a link, without "www.". */
export function hostOf(href: string): string {
  const origin = originOf(href)
  return origin ? origin.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/:\d+$/, '') : href
}
