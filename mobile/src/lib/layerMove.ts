/** What is open over the pages: a bot's chat (from Bots or Search) or Search itself. */
export type Layer = { kind: 'chat'; profile: string; find?: string } | { kind: 'search' }

const same = (a: Layer, b: Layer) => (a.kind === 'chat' ? b.kind === 'chat' && a.profile === b.profile : b.kind === 'search')

/**
 * How the next chat (or Search) comes in. 'enter': from the side. 'swap': in place of the one that is open. 'return': it
 * was just sliding away, so it turns round. A chat that is leaving no longer counts as open: a bot tapped right after
 * Back used to be put in the leaving chat's place and was thrown away with it, so the tap did nothing (KHA-159).
 */
export function layerMove(open: Layer | null, next: Layer, leaving: boolean): 'enter' | 'swap' | 'return' {
  if (!open) return 'enter'
  if (!leaving) return 'swap'
  return same(open, next) ? 'return' : 'enter'
}
