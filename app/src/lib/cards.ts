/**
 * Rich cards a bot can put in a reply, PC and iPhone alike (Owner, 2026-11-20: "maps and Spotify interactive cards
 * and many interactive cards"). A bot writes a fenced block with one "key: value" per line:
 *
 *   ```map                     ```music                    ```product
 *   name: Burj Khalifa         title: Good News             name: Sony WH-1000XM6
 *   address: 1 Sheikh Mohammed artist: Mac Miller           price: USD 349
 *   photo: <image url or path> album: Circles               store: Amazon.co.uk
 *   lat: 25.1972               artwork: <image url>         url: https://...
 *   lng: 55.2744               url: <Spotify or Apple link> photo: <image url or path>
 *   ```                        ```                          ```
 *
 * Only the name (map, product) or title + artist (music) is required: the hub fills missing place coordinates
 * (OpenStreetMap) and a missing album cover and link (Apple's free music search).
 * The blocks are taken out of the text; each becomes a card under the message.
 */

export type RichCard =
  | { kind: 'map'; name: string; address?: string; photo?: string; lat?: number; lng?: number; note?: string }
  | { kind: 'music'; title: string; artist: string; album?: string; artwork?: string; url?: string; spotify?: string }
  | { kind: 'product'; name: string; price?: string; store?: string; url?: string; photo?: string; note?: string; storePhoto?: string; found?: boolean }
  // A drive from one place to another (Owner, 2026-11-21): the hub fills both ends' coordinates, the drive time,
  // the distance and the road's shape (OpenStreetMap + OSRM).
  | { kind: 'route'; from: string; to: string; avoid?: string; note?: string; minutes?: number; km?: number;
      a?: [number, number]; b?: [number, number]; path?: [number, number][] }
  // One of the owner's iPhone Shortcuts, run with one tap (24 Nov 2026): parking SMS, a HomeKit scene, an alarm, a
  // Focus mode. `input` is handed to the shortcut as text. iOS never lets an app run a shortcut without a tap.
  | { kind: 'shortcut'; name: string; input?: string; note?: string }

const BLOCK = /\n?```(map|place|location|route|directions|drive|music|song|track|playlist|product|shortcut|canvas)[^\n]*\n([\s\S]*?)(?:```|$)/gi

function fields(body: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of body.split('\n')) {
    const m = /^\s*([A-Za-z][\w ]{0,20}?)\s*:\s*(.+?)\s*$/.exec(line)
    if (m) out[m[1]!.toLowerCase().replace(/\s+/g, '')] = m[2]!
  }
  return out
}

const num = (v?: string) => (v && Number.isFinite(Number(v)) ? Number(v) : undefined)

function toCard(kind: string, f: Record<string, string>): RichCard | null {
  const k = kind.toLowerCase()
  if (k === 'map' || k === 'place' || k === 'location') {
    const name = f.name || f.place || f.title || f.address
    if (!name) return null
    let lat = num(f.lat ?? f.latitude)
    let lng = num(f.lng ?? f.lon ?? f.longitude)
    if ((lat === undefined || lng === undefined) && f.coordinates) {
      const [a, b] = f.coordinates.split(/[ ,]+/).map(Number)
      if (Number.isFinite(a) && Number.isFinite(b)) { lat = a; lng = b }
    }
    return { kind: 'map', name, address: f.address !== name ? f.address : undefined, photo: f.photo || f.image, lat, lng, note: f.note }
  }
  if (k === 'route' || k === 'directions' || k === 'drive') {
    const from = f.from || f.start || f.origin
    const to = f.to || f.destination || f.end
    if (!from || !to) return null
    return { kind: 'route', from, to, avoid: f.avoid, note: f.note }
  }
  if (k === 'shortcut') {
    const name = f.name || f.shortcut || f.title
    if (!name) return null
    return { kind: 'shortcut', name, input: f.input || f.text, note: f.note }
  }
  if (k === 'music' || k === 'song' || k === 'track' || k === 'playlist') {
    const title = f.title || f.song || f.track || f.name
    const artist = f.artist || f.by || ''
    if (!title) return null
    return { kind: 'music', title, artist, album: f.album, artwork: f.artwork || f.cover || f.image, url: f.url || f.link, spotify: f.spotify }
  }
  const name = f.name || f.title || f.product
  if (!name) return null
  return { kind: 'product', name, price: f.price, store: f.store || f.shop, url: f.url || f.link, photo: f.photo || f.image, note: f.note }
}

/** Take the card blocks out of a reply. While a reply is still streaming, an unfinished block is hidden. */
export function splitCards(text: string): { body: string; cards: RichCard[] } {
  if (!text.includes('```')) return { body: text, cards: [] }
  const cards: RichCard[] = []
  let canvas = false
  const body = text.replace(BLOCK, (_whole, kind: string, inner: string) => {
    // A ```canvas block is for the Canvas page only (canvasStory.ts): never shown in the chat.
    if (kind.toLowerCase() === 'canvas') { canvas = true; return '\n' }
    const card = toCard(kind, fields(inner))
    if (card) cards.push(card)
    return '\n'
  })
  return cards.length || canvas ? { body: body.replace(/\n{3,}/g, '\n\n').trim(), cards } : { body: text, cards: [] }
}

const LINK = /\[([^\]\n]+)\]\((https:\/\/[^\s)]*(?:\([^\s)]*\)[^\s)]*)*)\)/g
const MONEY = /(?:\b(?:AED|USD|EUR|GBP|SAR|QAR|KWD|INR|TRY|Dhs?\.?)|US\$|[$\u20ac\u00a3\u20b9])\s?\d[\d,.]*\d|(?:\bAED|US\$|[$\u20ac\u00a3\u20b9])\s?\d\b|\b\d[\d,.]*\s?(?:AED\b|USD\b|EUR\b|GBP\b|SAR\b|\u20ac|\u00a3|dirhams?\b|dollars\b|euros?\b)/i
/** Pages about money or an account, not about a thing with a look. */
const NOT_AN_ITEM = /\/(?:account|orders?|order-history|your-account|cart|basket|checkout|login|sign-?in|track(?:ing)?|help|support|invoices?|billing|pricing|plans?|subscriptions?|news|blog|articles?|docs?|search|s)(?:[/?#.]|$)/i
const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/**
 * Things a bot found and linked with a price, but sent as plain text: they get the same photo card a ```product block
 * gives, so what was found is always shown, whichever model answered (Owner, 28 Dec 2026: a found game skin came without
 * its picture). `found` cards only show once the hub has a photo, since the text already says the rest. A source link
 * in brackets, "([reuters.com](...))", is where a fact came from, not a thing.
 */
export function foundItems(body: string, cards: RichCard[] = []): RichCard[] {
  if (cards.some((c) => c.kind === 'product') || !body.includes('](https://') || !MONEY.test(body)) return []
  const out: Extract<RichCard, { kind: 'product' }>[] = []
  for (const line of body.replace(/```[\s\S]*?(?:```|$)/g, '').split('\n')) {
    const links = [...line.matchAll(LINK)].filter((m) => !(line[m.index! - 1] === '(' && line[m.index! + m[0].length] === ')'))
    const said = line.replace(LINK, '$1')
    const price = said.match(MONEY)
    if (!links.length || !price || /^\s*(?:million|billion|bn\b|m\b|k\b)/i.test(said.slice(price.index! + price[0].length))) continue
    for (const m of links) {
      let page: URL
      try { page = new URL(m[2]!) } catch { continue }
      if (page.pathname.length < 2 || NOT_AN_ITEM.test(page.pathname)) continue
      const label = m[1]!.replace(/[*_`]/g, '').trim()
      const host = letters(page.hostname.replace(/^www\./, ''))
      const isShop = host.includes(letters(label)) || /^[\w-]+(?:\.[a-z]{2,})+$/i.test(label) || letters(label).startsWith(letters(page.hostname.replace(/^www\./, '').split('.')[0]!))
      // The link says the thing's name, or only the shop's: then the bold words (or the start of the line) name it.
      let name = label
      if (isShop) {
        if (links.length > 1) continue
        name = (line.match(/\*\*(.+?)\*\*/)?.[1] ?? line).replace(LINK, '').replace(/^[\s>*\-\u2022\d.)|]+/, '').replace(/[*_`]/g, '')
        name = name.replace(/^[^:|]{2,30}:\s+(?=\S)/, '')
        const at = name.search(MONEY)
        if (at >= 0) name = name.slice(0, at)
        name = name.replace(/[\s,;:(|\u2013\u2014-]*(?:\b(?:for|at|is|costs?|about|around|approx\.?|from|only|just|on|now)\b[\s:~]*)*$/i, '').replace(/[\s,;:(|\u2013\u2014-]+$/, '').trim()
      }
      if (name.length < 3 || name.length > 90 || !/\p{L}/u.test(name) || out.some((c) => c.url === m[2])) continue
      out.push({ kind: 'product', name, price: price[0].trim(), store: isShop ? label : undefined, url: m[2], found: true })
      if (out.length === 5) return out
    }
  }
  return out
}

/** What a reply to a card quotes: "📍 Example Bistro", "🎵 Good News · Mac Miller", "🛍 Sony WH-1000XM6". */
export function cardSnippet(cards: RichCard[]): string {
  return cards.map((c) => c.kind === 'shortcut' ? `\u{26A1} ${c.name}` : c.kind === 'route' ? `\u{1F697} ${c.from} \u2192 ${c.to}` : c.kind === 'map' ? `\u{1F4CD} ${c.name}` : c.kind === 'music' ? `\u{1F3B5} ${c.title}${c.artist ? ` · ${c.artist}` : ''}`
    : `\u{1F6CD} ${c.name}${c.price ? ` · ${c.price}` : ''}`).join(', ').slice(0, 140)
}

/** The address that runs one of the owner's Shortcuts on an iPhone (or a Mac). In the iPhone app it comes back to
 *  the chat afterwards (groovebot://shortcut-done steps back); from a browser, `back` is left out. */
export function shortcutUrl(card: { name: string; input?: string }, back = 'groovebot://shortcut-done'): string {
  const input = card.input ? `&input=text&text=${encodeURIComponent(card.input)}` : ''
  if (!back) return `shortcuts://run-shortcut?name=${encodeURIComponent(card.name)}${input}`
  const ret = encodeURIComponent(back)
  return `shortcuts://x-callback-url/run-shortcut?name=${encodeURIComponent(card.name)}${input}&x-success=${ret}&x-cancel=${ret}&x-error=${ret}`
}

/** One place to open something: the app's own link (opens the app, Owner 2026-11-21: "direct to apps, not
 *  websites"), and the web page as the fallback when that app isn't installed. */
export type AppLink = { id: string; label: string; app: string; url: string }

/** Where a place opens: Apple Maps, Google Maps or Waze apps, each with its website as the fallback. */
export function mapLinks(card: Extract<RichCard, { kind: 'map' }>): AppLink[] {
  const name = encodeURIComponent(card.name)
  const q = encodeURIComponent(card.address ? `${card.name}, ${card.address}` : card.name)
  const at = card.lat !== undefined && card.lng !== undefined ? `${card.lat},${card.lng}` : ''
  return [
    { id: 'apple', label: 'Apple Maps',
      app: at ? `maps://?ll=${at}&q=${name}` : `maps://?q=${q}`,
      url: at ? `https://maps.apple.com/?ll=${at}&q=${name}` : `https://maps.apple.com/?q=${q}` },
    { id: 'google', label: 'Google Maps',
      app: at ? `comgooglemaps://?q=${name}&center=${at}` : `comgooglemaps://?q=${q}`,
      url: at ? `https://www.google.com/maps/search/?api=1&query=${at}` : `https://www.google.com/maps/search/?api=1&query=${q}` },
    { id: 'waze', label: 'Waze',
      app: at ? `waze://?ll=${at}&navigate=yes` : `waze://?q=${q}&navigate=yes`,
      url: at ? `https://waze.com/ul?ll=${at}&navigate=yes` : `https://waze.com/ul?q=${q}&navigate=yes` },
  ]
}

/** Where a song opens: the Spotify and Apple Music apps, with their websites as the fallback. */
export function musicLinks(card: { title: string; artist?: string; spotify?: string; apple?: string; url?: string }): AppLink[] {
  const q = [card.title, card.artist].filter(Boolean).join(' ')
  const exact = /open\.spotify\.com\/(track|album|artist|playlist)\/(\w+)/.exec(card.spotify ?? '')
  const out: AppLink[] = [{ id: 'spotify', label: 'Spotify', app: exact ? `spotify:${exact[1]}:${exact[2]}` : `spotify:search:${encodeURIComponent(q)}`,
    url: card.spotify ?? `https://open.spotify.com/search/${encodeURIComponent(q)}` }]
  const apple = card.apple ?? (card.url && /music\.apple\.com/.test(card.url) ? card.url : undefined)
  if (apple) out.push({ id: 'apple', label: 'Apple Music', app: apple.replace(/^https:\/\//, 'music://'), url: apple })
  return out
}

/**
 * The map around a place, as OpenStreetMap tiles laid out so the place sits in the middle of a `width` x `height`
 * box (Owner, 2026-11-21: map cards show the location on a map, not a photo of the place). Each tile is 256 px.
 * Esri's satellite imagery with its place-name label layer (free, no key; satellite view since 2026-12-06, from the Mac tester's fixes): OpenStreetMap's own tile servers refuse apps and CARTO now needs a key.
 */
export function mapMosaic(lat: number, lng: number, width: number, height: number, zoom = 16): { url: string; left: number; top: number }[] {
  const n = 2 ** zoom
  const fx = ((lng + 180) / 360) * n
  const rad = (lat * Math.PI) / 180
  const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n
  const px = fx * 256 - width / 2  // world pixel at the box's left edge
  const py = fy * 256 - height / 2
  const out: { url: string; left: number; top: number }[] = []
  for (let tx = Math.floor(px / 256); tx * 256 < px + width; tx++) {
    for (let ty = Math.floor(py / 256); ty * 256 < py + height; ty++) {
      if (ty < 0 || ty >= n) continue
      out.push({ url: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${ty}/${((tx % n) + n) % n}`, left: tx * 256 - px, top: ty * 256 - py })
    }
  }
  return out
}

/** The street names and place labels drawn over a satellite tile (a second, transparent layer). */
export const mapLabels = (tileUrl: string) => tileUrl.replace('services/World_Imagery', 'services/Reference/World_Boundaries_and_Places')

/** An OpenStreetMap tile around the place, for a card with coordinates but no photo. */
export function mapTile(lat: number, lng: number, zoom = 15): string {
  const n = 2 ** zoom
  const x = Math.floor(((lng + 180) / 360) * n)
  const rad = (lat * Math.PI) / 180
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n)
  return `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`
}

/** A card photo's address on the hub: a web picture goes through the hub (shops block pictures shown on other
 *  sites), a file on the PC through the hub's file route. `media` adds the hub address and token. */
export function cardImage(src: string | undefined, media: (path: string) => string, localFile: (path: string) => string): string | undefined {
  if (!src) return undefined
  if (/^https?:/.test(src)) return media(`/api/cards/image?url=${encodeURIComponent(src)}`)
  return localFile(src)
}

/** What the hub fills in for a card: /api/cards/lookup returns the same card with the gaps filled. */
export function lookupPath(card: RichCard): string {
  // `v` skips answers the app saved before: a miss was kept for a day until 2026-12-08 (and before address-only
  // place lookup); the hub now keeps a miss for two minutes.
  return `/api/cards/lookup?card=${encodeURIComponent(JSON.stringify(card))}&v=3`
}

/** True when the hub could add something (a photo, cover, link or coordinates). */
export function needsLookup(card: RichCard): boolean {
  if (card.kind === 'map') return card.lat === undefined || card.lng === undefined
  if (card.kind === 'music') return !card.artwork || (!card.url && !card.spotify)
  if (card.kind === 'route') return card.minutes === undefined || !card.path
  // A product's own picture comes from the shop page of its link: the bot's saved photo can belong to another
  // product (a Doors shirt showed the Sublime shirt, 2026-12-03).
  if (card.kind === 'product') return (!!card.url || /^https:/.test(card.photo ?? '')) && !card.storePhoto
  return false
}

/** Where a drive opens: Apple Maps directions, Google Maps (avoiding tolls when asked) or Waze. */
export function routeLinks(card: Extract<RichCard, { kind: 'route' }>): AppLink[] {
  const from = card.a ? card.a.join(',') : encodeURIComponent(card.from)
  const to = card.b ? card.b.join(',') : encodeURIComponent(card.to)
  const tolls = /toll/i.test(card.avoid ?? '')
  // Google's own maps.google.com link opens the Google Maps app on an iPhone; "dirflg=dt" = driving, avoid tolls.
  const google = `https://maps.google.com/?saddr=${from}&daddr=${to}&dirflg=d${tolls ? 't' : ''}`
  return [
    { id: 'apple', label: 'Directions', app: `maps://?saddr=${from}&daddr=${to}&dirflg=d`, url: `https://maps.apple.com/?saddr=${from}&daddr=${to}&dirflg=d` },
    { id: 'google', label: tolls ? 'Google Maps, no tolls' : 'Google Maps', app: google, url: google },
    { id: 'waze', label: 'Waze', app: card.b ? `waze://?ll=${card.b.join(',')}&navigate=yes` : `waze://?q=${to}&navigate=yes`,
      url: card.b ? `https://waze.com/ul?ll=${card.b.join(',')}&navigate=yes` : `https://waze.com/ul?q=${to}&navigate=yes` },
  ]
}

/** "1 h 45 min · 158 km" for a route card. */
export function routeSummary(card: Extract<RichCard, { kind: 'route' }>): string {
  if (card.minutes === undefined) return 'Finding the drive\u2026'
  const h = Math.floor(card.minutes / 60), m = Math.round(card.minutes % 60)
  const time = h ? `about ${h} h${m ? ` ${m} min` : ''}` : `about ${m} min`
  return [time, card.km !== undefined ? `${Math.round(card.km)} km` : ''].filter(Boolean).join(' \u00b7 ')
}

/**
 * A map box that shows a whole route: the zoom and tiles that fit every point with some margin, and where each
 * point lands in the box (for the road line and the two pins).
 */
export function mapFrame(points: [number, number][], width: number, height: number, pad = 36):
  { tiles: { url: string; left: number; top: number }[]; at: (p: [number, number]) => { x: number; y: number } } {
  const world = (lat: number, lng: number, z: number) => {
    const n = 2 ** z * 256
    const rad = (lat * Math.PI) / 180
    return { x: ((lng + 180) / 360) * n, y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n }
  }
  let zoom = 15
  for (; zoom > 3; zoom--) {
    const xs = points.map((p) => world(p[0], p[1], zoom))
    const w = Math.max(...xs.map((q) => q.x)) - Math.min(...xs.map((q) => q.x))
    const h = Math.max(...xs.map((q) => q.y)) - Math.min(...xs.map((q) => q.y))
    if (w <= width - pad * 2 && h <= height - pad * 2) break
  }
  const lats = points.map((p) => p[0]), lngs = points.map((p) => p[1])
  const centre: [number, number] = [(Math.max(...lats) + Math.min(...lats)) / 2, (Math.max(...lngs) + Math.min(...lngs)) / 2]
  const c = world(centre[0], centre[1], zoom)
  return {
    tiles: mapMosaic(centre[0], centre[1], width, height, zoom),
    at: (p) => { const q = world(p[0], p[1], zoom); return { x: q.x - c.x + width / 2, y: q.y - c.y + height / 2 } },
  }
}
/** The picture a product card shows: the shop's own photo for the card's link when the hub found one, else the
 *  bot's photo. */
export const productPhoto = (card: Extract<RichCard, { kind: 'product' }>) => card.storePhoto || card.photo
