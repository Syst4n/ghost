/** Map, music and product cards under a bot's reply (lib/cards.ts). iPhone twin: mobile/src/components/RichCards.tsx. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, CornerUpLeft, MapPin, Music2, ShoppingBag, Zap } from 'lucide-react'
import { SiteIcon } from './Cards'
import { webUrl } from '../lib/links'
import { hub, isMacDesktop, isTauri } from '../lib/hub'
import { openExternal } from '../lib/open'
import { cardImage, lookupPath, mapFrame, mapLabels, mapLinks, mapMosaic, routeLinks, routeSummary, musicLinks, needsLookup, productPhoto, shortcutUrl, type AppLink, type RichCard } from '../lib/cards'

/** A photo given as a path on the computer goes through the hub; a web address loads as is. */
const imageUrl = (src?: string) => (hub.demo ? src : cardImage(src, (p) => hub.media(p), (p) => hub.localFile(p)))
const open = (url?: string) => { if (url) void openExternal(url).catch(() => window.open(url, '_blank', 'noopener')) }
/** On a phone the app opens (Maps, Google Maps, Waze, Spotify, Music). On a Mac, Apple Maps, Apple Music and Spotify
 *  open their Mac apps and the rest the web. On Windows Spotify opens its Windows app and the rest open on the web,
 *  since Apple Maps, Waze and Apple Music have no Windows app (Owner, 2026-11-21). */
const phoneBrowser = () => /iPhone|iPad|Android/i.test(navigator.userAgent)
/** Apple's apps come first where they exist: phones and Macs. */
const appleFirst = () => phoneBrowser() || isMacDesktop()
const hasDesktopApp = (l: AppLink) => l.id === 'spotify' || (isMacDesktop() && l.id === 'apple')
const openApp = (l: AppLink) => {
  if (isTauri() && hasDesktopApp(l)) { void openExternal(l.app).catch(() => open(l.url)); return }
  if (phoneBrowser() || hasDesktopApp(l)) { window.location.href = l.app; return }
  open(l.url)
}

/** The card with the gaps the hub filled, and whether that lookup is still running. */
function useLookup(card: RichCard): { filled: RichCard & { apple?: string }; loading: boolean } {
  const [state, setState] = useState(() => ({ filled: card as RichCard & { apple?: string }, loading: !hub.demo && needsLookup(card) }))
  useEffect(() => {
    const loading = !hub.demo && needsLookup(card)
    setState({ filled: card, loading })
    if (!loading) return
    let live = true
    hub.rest<RichCard>(lookupPath(card))
      .then((c) => { if (live) setState({ filled: { ...card, ...c }, loading: false }) })
      .catch((err: unknown) => { console.warn('card lookup failed', err); if (live) setState({ filled: card, loading: false }) })
    return () => { live = false }
  }, [JSON.stringify(card)]) // eslint-disable-line react-hooks/exhaustive-deps
  return state
}

const useFilled = (card: RichCard) => useLookup(card).filled

const MAP_W = 460
const MAP_H = 220

function MapCard({ card }: { card: Extract<RichCard, { kind: 'map' }> }) {
  const c = useFilled(card) as typeof card
  const hasMap = c.lat !== undefined && c.lng !== undefined
  const links = mapLinks(c)
  return (
    <div className="rich-card map-card">
      <button className="rich-media" onClick={() => openApp(links[appleFirst() ? 0 : 1]!)} aria-label={`Open ${c.name} in maps`}>
        {hasMap ? (
          <span className="map-mosaic">
            <span className="map-mosaic-inner">
              {mapMosaic(c.lat!, c.lng!, MAP_W, MAP_H, 14).map((t) => (
                <span key={t.url} className="map-tile" style={{ left: t.left, top: t.top }}>
                  <img src={imageUrl(t.url)} alt="" loading="lazy" />
                  <img src={imageUrl(mapLabels(t.url))} alt="" loading="lazy" />
                </span>
              ))}
              <span className="map-credit">Esri, Maxar, Earthstar Geographics, OpenStreetMap</span>
              {/* Apple Maps style pin: a red disc with a white rim and a small pointer to the spot */}
              <span className="map-pin"><span className="map-pin-head"><MapPin size={15} color="#fff" strokeWidth={2.4} /></span><span className="map-pin-tip" /></span>
            </span>
          </span>
        ) : <span className="rich-media-empty"><MapPin size={28} /></span>}
      </button>
      <div className="rich-body map-body">
        <div className="map-name">{c.name}</div>
        {c.address && c.address !== c.name && <div className="rich-sub">{c.address}</div>}
        {c.note && <div className="rich-sub">{c.note}</div>}
        <div className="map-actions">
          <button className="map-btn primary" onClick={() => openApp(appleFirst() ? { ...links[0]!, app: links[0]!.app.replace(/[?&](ll|q)=/, '?daddr=') } : links[1]!)}>Directions</button>
          {links.slice(1).map((l) => <button key={l.id} className="map-btn" onClick={() => openApp(l)}>{l.label}</button>)}
        </div>
      </div>
    </div>
  )
}

function MusicCard({ card }: { card: Extract<RichCard, { kind: 'music' }> }) {
  const c = useFilled(card) as typeof card & { apple?: string }
  const links = musicLinks(c)
  return (
    <div className="rich-card music-card">
      <button className="music-art" onClick={() => openApp(links[0]!)} aria-label={`Play ${c.title}`}>
        {c.artwork ? <img src={imageUrl(c.artwork)} alt="" loading="lazy" /> : <Music2 size={26} />}
      </button>
      <div className="rich-body">
        <div className="rich-title">{c.title}</div>
        <div className="rich-sub">{[c.artist, c.album].filter(Boolean).join(' · ')}</div>
        <div className="rich-actions">
          {links.map((l) => <button key={l.id} className="pill-btn sm" onClick={() => openApp(l)}>{l.label}</button>)}

        </div>
      </div>
    </div>
  )
}

type ProductData = Extract<RichCard, { kind: 'product' }>

/** One product in the ChatGPT-style row: the shop's photo on a soft square, then name, price and shop. */
function ProductTile({ card: given, onReply }: { card: ProductData; onReply?: (card: ProductData) => void }) {
  const { filled, loading } = useLookup(given)
  const card = filled as ProductData
  const [failed, setFailed] = useState<string[]>([])
  // The shop's photo for this link first; if it won't load, the bot's own photo.
  const src = [productPhoto(card), card.photo].find((s) => s && !failed.includes(s))
  const picture = src ? imageUrl(src) : undefined
  const link = card.url ? webUrl(card.url) : null
  const store = card.store || link?.hostname.replace(/^www\./, '')
  if (card.found && !picture) return null // the text says the rest; only a photo adds something (foundItems)
  return (
    <div className="product-tile">
      <button className="product-hit" onClick={() => open(card.url)} disabled={!card.url} aria-label={[card.name, card.price, store].filter(Boolean).join(', ')} title={card.note}>
        <span className={`product-photo${loading && !picture ? ' loading' : ''}`}>
          {picture ? <img key={src} src={picture} alt="" loading="lazy" onError={() => setFailed((f) => [...f, src!])} />
            : loading ? null : <ShoppingBag size={26} />}
        </span>
        <span className="product-name">{card.name}</span>
        {card.price && <span className="product-price">{card.price}</span>}
        {store && <span className="product-store">{link && <SiteIcon url={link} />}<span>{store}</span></span>}
        {card.note && <span className="product-note">{card.note}</span>}
      </button>
      {onReply && <button className="product-reply" onClick={() => onReply(given)} aria-label={`Reply about ${card.name}`}><CornerUpLeft size={14} /></button>}
    </div>
  )
}

/** Products side by side in a row that scrolls sideways, with arrows when it overflows (like ChatGPT's shopping
 *  results). One product is the same tile on its own. */
export function ProductCarousel({ cards, onReply }: { cards: ProductData[]; onReply?: (card: ProductData) => void }) {
  const row = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ atStart: true, atEnd: true })
  const measure = useCallback(() => {
    const el = row.current
    if (!el) return
    const atStart = el.scrollLeft <= 2
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2
    // Same edges: keep the old object so a window or sidebar resize doesn't re-render the chat.
    setEdges((last) => last.atStart === atStart && last.atEnd === atEnd ? last : { atStart, atEnd })
  }, [])
  useLayoutEffect(() => {
    const el = row.current
    // The observer reports once right away, after layout and before paint. Measuring here as well made the browser lay
    // out the whole chat an extra time for each row of cards.
    if (!el || typeof ResizeObserver === 'undefined') { measure(); return }
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [measure, cards.length])
  const page = (dir: 1 | -1) => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.8, behavior: 'smooth' })
  return (
    <div className="product-carousel">
      <div className="product-row" ref={row} onScroll={measure}>
        {cards.map((c, i) => <ProductTile key={`${i}-${c.url ?? c.name}`} card={c} onReply={onReply} />)}
      </div>
      {!edges.atStart && <button className="product-arrow left" onClick={() => page(-1)} aria-label="Previous products"><ChevronLeft size={18} /></button>}
      {!edges.atEnd && <button className="product-arrow right" onClick={() => page(1)} aria-label="More products"><ChevronRight size={18} /></button>}
    </div>
  )
}

/** A drive from A to B in the Apple Maps style: the road on a dark map with a start dot and an end pin, the drive
 *  time and distance, and one-tap Directions, Google Maps (avoiding tolls when asked) and Waze. */
function RouteCard({ card }: { card: Extract<RichCard, { kind: 'route' }> }) {
  const c = useFilled(card) as typeof card
  const links = routeLinks(c)
  const pts = c.path && c.path.length > 1 ? c.path : c.a && c.b ? [c.a, c.b] : null
  const frame = pts ? mapFrame(pts, MAP_W, MAP_H) : null
  return (
    <div className="rich-card map-card route-card">
      <button className="rich-media" onClick={() => openApp(appleFirst() ? links[0]! : links[1]!)} aria-label={`Directions from ${c.from} to ${c.to}`}>
        {frame ? (
          <span className="map-mosaic">
            <span className="map-mosaic-inner" style={{ top: 0 }}>
              {frame.tiles.map((t) => (
                <span key={t.url} className="map-tile" style={{ left: t.left, top: t.top }}>
                  <img src={imageUrl(t.url)} alt="" loading="lazy" />
                  <img src={imageUrl(mapLabels(t.url))} alt="" loading="lazy" />
                </span>
              ))}
              <svg className="route-line" width={MAP_W} height={MAP_H} viewBox={`0 0 ${MAP_W} ${MAP_H}`}>
                <polyline points={pts!.map((p) => { const q = frame.at(p); return `${q.x},${q.y}` }).join(' ')} fill="none" stroke="#fff" strokeWidth="8" strokeLinejoin="round" strokeLinecap="round" opacity="0.9" />
                <polyline points={pts!.map((p) => { const q = frame.at(p); return `${q.x},${q.y}` }).join(' ')} fill="none" stroke="#0a84ff" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" />
                {(() => { const s = frame.at(pts![0]!); return <circle cx={s.x} cy={s.y} r="7" fill="#fff" stroke="#0a84ff" strokeWidth="4" /> })()}
                {(() => { const e = frame.at(pts![pts!.length - 1]!); return <g transform={`translate(${e.x - 14},${e.y - 38})`}><circle cx="14" cy="14" r="13" fill="#ff3b30" stroke="#fff" strokeWidth="2.5" /><path d="M9 26 L14 36 L19 26 Z" fill="#fff" /></g> })()}
              </svg>
              <span className="map-credit">Esri, Maxar, Earthstar Geographics, OpenStreetMap, OSRM</span>
            </span>
          </span>
        ) : <span className="rich-media-empty"><MapPin size={28} /></span>}
      </button>
      <div className="rich-body map-body">
        <div className="map-name">{c.from} {'\u2192'} {c.to}</div>
        <div className="rich-sub">{routeSummary(c)}{/toll/i.test(c.avoid ?? '') ? ' \u00b7 toll-free option in Google Maps' : ''}</div>
        {c.note && <div className="rich-sub">{c.note}</div>}
        <div className="map-actions">
          {links.map((l, i) => <button key={l.id} className={`map-btn${i === 0 ? ' primary' : ''}`} onClick={() => openApp(i === 0 && !appleFirst() ? links[1]! : l)}>{l.label}</button>)}
        </div>
      </div>
    </div>
  )
}

/** One of the owner's iPhone Shortcuts. In the web app on a phone (or on a Mac) the button runs it; on Windows,
 *  which has no Shortcuts, the card says to tap it on the iPhone. */
function ShortcutCard({ card }: { card: Extract<RichCard, { kind: 'shortcut' }> }) {
  const runs = phoneBrowser() || isMacDesktop()
  // The Mac app hands shortcuts:// to macOS (a web view can't follow it); a browser follows the link itself.
  const run = () => { const url = shortcutUrl(card, ''); if (isTauri()) void openExternal(url).catch(() => {}); else window.location.href = url }
  return (
    <div className="rich-card shortcut-card">
      <span className="shortcut-icon" aria-hidden="true"><Zap size={20} fill="currentColor" /></span>
      <div className="rich-body">
        <div className="rich-title">{card.name}</div>
        <div className="rich-sub">{card.note || (card.input ? `Shortcut \u00b7 ${card.input}` : 'Shortcut')}</div>
        <div className="rich-actions">
          {runs ? <button className="pill-btn sm" onClick={run}>Run shortcut</button>
            : <span className="rich-sub">Tap Run on your iPhone</span>}
        </div>
      </div>
    </div>
  )
}

export function RichCards({ cards }: { cards: RichCard[] }) {
  if (!cards.length) return null
  return (
    <div className="rich-cards">
      {cards.map((c, i) => c.kind === 'map' ? <MapCard key={i} card={c} /> : c.kind === 'music' ? <MusicCard key={i} card={c} />
        : c.kind === 'route' ? <RouteCard key={i} card={c} /> : c.kind === 'shortcut' ? <ShortcutCard key={i} card={c} /> : <ProductCarousel key={i} cards={[c]} />)}
    </div>
  )
}
