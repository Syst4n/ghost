/**
 * Map, music and product cards under a bot's reply, and live page cards (shared rules: app/src/lib/cards.ts).
 * PC twin: app/src/components/RichCards.tsx and PageCard in FileCard.tsx.
 */
import { useEffect, useState } from 'react'
import { AppState, ActionSheetIOS, ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { Image } from 'expo-image'
import Svg, { Circle, Path, Polyline } from 'react-native-svg'
import { cardImage, lookupPath, mapFrame, mapLabels, mapLinks, mapMosaic, routeLinks, routeSummary, musicLinks, needsLookup, productPhoto, shortcutUrl, type AppLink, type RichCard } from '@shared/lib/cards'
import { Linking } from 'react-native'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { openLink } from './Links'
import { openFile } from './openFile'
import { hasWebView } from './openFile'
import { DocIcon } from './DocIcon'
import { Icon } from './Icon'
import { isPageApp, isPageDoc, pageAppTitle, pageViewUrl } from '@shared/lib/page'
import { pageFileTitle } from '@shared/lib/files'
import { PagePreview, usePage } from './PageDoc'
import { font, useColors, themedStyles } from '../theme'

const WebView = hasWebView ? (require('react-native-webview') as typeof import('react-native-webview')).WebView : null
const imageUrl = (src?: string) => (hub.demo ? src : cardImage(src, (p) => hub.media(p), (p) => hub.localFile(p)))

/** The card with the gaps the hub filled, and whether that lookup is still running. */
function useLookup<T extends RichCard>(card: T): { filled: T & { apple?: string }; loading: boolean } {
  const [state, setState] = useState(() => ({ filled: card as T & { apple?: string }, loading: !hub.demo && needsLookup(card) }))
  const key = JSON.stringify(card)
  useEffect(() => {
    const loading = !hub.demo && needsLookup(card)
    setState({ filled: card, loading })
    if (!loading) return
    let live = true
    hub.rest<T>(lookupPath(card))
      .then((c) => { if (live) setState({ filled: { ...card, ...c }, loading: false }) })
      .catch((err: unknown) => { console.warn('card lookup failed', err); if (live) setState({ filled: card, loading: false }) })
    return () => { live = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return state
}

function useFilled<T extends RichCard>(card: T): T & { apple?: string } {
  return useLookup(card).filled
}

/** Open the app itself (Maps, Google Maps, Waze, Spotify, Music); its website only when the app isn't installed. */
function openApp(link: AppLink) {
  Linking.openURL(link.app).catch(() => openLink(link.url))
}

/** Tap a card: pick which app opens it (one choice opens at once). */
function chooseApp(title: string, links: AppLink[]) {
  haptic('selection')
  if (links.length === 1) { openApp(links[0]!); return }
  if (Platform.OS === 'ios') {
    ActionSheetIOS.showActionSheetWithOptions(
      { title, options: [...links.map((l) => l.label), 'Cancel'], cancelButtonIndex: links.length },
      (i) => { if (i < links.length) openApp(links[i]!) })
  } else {
    Alert.alert(title, undefined, [...links.map((l) => ({ text: l.label, onPress: () => openApp(l) })), { text: 'Cancel', style: 'cancel' as const }])
  }
}
const chooseMap = (card: Extract<RichCard, { kind: 'map' }>) => chooseApp(card.name, mapLinks(card))

const MAP_H = 200

function MapCard({ card }: { card: Extract<RichCard, { kind: 'map' }> }) {
  const colors = useColors()
  const s = useStyles()
  const c = useFilled(card)
  const { width: screen } = useWindowDimensions()
  const boxW = Math.min(screen - 48, 520)
  const hasMap = c.lat !== undefined && c.lng !== undefined
  const links = mapLinks(c)
  const [apple, google, waze] = links as [AppLink, AppLink, AppLink]
  // Apple Maps style (Owner, 2026-11-21: "look like something from Apple or Google"): a dark map with street
  // labels and a round red pin, the name and area under it, then a blue Directions button (Apple Maps, driving)
  // and one-tap Google Maps and Waze. Tapping the map opens the place in Apple Maps.
  const at = hasMap ? `${c.lat},${c.lng}` : encodeURIComponent(c.address ? `${c.name}, ${c.address}` : c.name)
  const directions: AppLink = { id: 'directions', label: 'Directions', app: `maps://?daddr=${at}&dirflg=d`, url: `https://maps.apple.com/?daddr=${at}&dirflg=d` }
  return (
    <View style={s.card}>
      <Pressable onPress={() => { haptic('selection'); openApp(apple) }} accessibilityRole="button" accessibilityLabel={`Open ${c.name} in Apple Maps`}
        style={[s.mapBox, { height: MAP_H }]}>
        {hasMap ? (
          <>
            {mapMosaic(c.lat!, c.lng!, boxW, MAP_H, 14).map((t) => (
              <View key={t.url} style={{ position: 'absolute', left: t.left, top: t.top, width: 256, height: 256 }}>
                <Image source={{ uri: imageUrl(t.url) }} style={s.fill} />
                <Image source={{ uri: imageUrl(mapLabels(t.url)) }} style={StyleSheet.absoluteFill} />
              </View>
            ))}
            <View style={[s.pin, { left: boxW / 2 - 17, top: MAP_H / 2 - 42 }]} pointerEvents="none">
              <View style={s.pinHead}><Icon name="mappin" size={15} color="#fff" /></View>
              <View style={s.pinTip} />
              <View style={s.pinDot} />
            </View>
            <Text style={s.credit}>Esri, Maxar, Earthstar Geographics, OpenStreetMap</Text>
          </>
        ) : <View style={s.empty}><Icon name="mappin.and.ellipse" size={28} color={colors.text3} /></View>}
      </Pressable>
      <View style={[s.mapBody, s.placeBody]}>
        <Text style={s.placeName} numberOfLines={1}>{c.name}</Text>
        {!!c.address && c.address !== c.name && <Text style={s.sub} numberOfLines={2}>{c.address}</Text>}
        {!!c.note && <Text style={s.sub} numberOfLines={2}>{c.note}</Text>}
        <View style={[s.appRow, s.placeActions]}>
          <Pressable onPress={() => { haptic('selection'); openApp(directions) }} accessibilityRole="button" accessibilityLabel="Directions in Apple Maps"
            style={({ pressed }) => [s.appBtn, s.placeBtn, s.appPrimary, s.placePrimary, pressed && s.pressed]}>
            <Icon name="car.fill" size={14} color="#fff" />
            <Text style={[s.appBtnText, s.placeBtnText, { color: '#fff' }]}>Directions</Text>
          </Pressable>
          {[google, waze].map((l) => (
            <Pressable key={l.id} onPress={() => { haptic('selection'); openApp(l) }} accessibilityRole="button" accessibilityLabel={`Open in ${l.label}`}
              style={({ pressed }) => [s.appBtn, s.placeBtn, pressed && s.pressed]}>
              <Text style={[s.appBtnText, s.placeBtnText]}>{l.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  )
}

function MusicCard({ card }: { card: Extract<RichCard, { kind: 'music' }> }) {
  const colors = useColors()
  const s = useStyles()
  const c = useFilled(card)
  const play = () => chooseApp([c.title, c.artist].filter(Boolean).join(' · '), musicLinks(c))
  return (
    <Pressable onPress={play} style={({ pressed }) => [s.card, s.row, pressed && s.pressed]} accessibilityRole="button" accessibilityLabel={`Play ${c.title} by ${c.artist}`}>
      <View style={s.art}>
        {c.artwork ? <Image source={{ uri: imageUrl(c.artwork) }} style={s.fill} contentFit="cover" transition={150} />
          : <Icon name="music.note" size={24} color={colors.text3} />}
      </View>
      <View style={[s.body, { flex: 1 }]}>
        <Text style={s.title} numberOfLines={1}>{c.title}</Text>
        <Text style={s.sub} numberOfLines={1}>{[c.artist, c.album].filter(Boolean).join(' · ')}</Text>
      </View>
      <View style={s.play}><Icon name="play.fill" size={14} color="#151515" /></View>
    </Pressable>
  )
}

type ProductData = Extract<RichCard, { kind: 'product' }>
const TILE_W = 164

const hostOf = (url?: string) => { try { return url ? new URL(url).hostname.replace(/^www\./, '') : undefined } catch { return undefined } }
const originOf = (url?: string) => { try { return url ? new URL(url).origin : undefined } catch { return undefined } }

/** One product in the ChatGPT-style row: the shop's photo on a soft square, then name, price and shop. Long-press
 *  replies to just this product (a sideways swipe scrolls the row). */
function ProductTile({ card: given, onReply, onPhoto }: { card: ProductData; onReply?: (card: ProductData) => void; onPhoto?: () => void }) {
  const colors = useColors()
  const s = useStyles()
  const { filled: card, loading } = useLookup(given)
  const [failed, setFailed] = useState<string[]>([])
  // The shop's photo for this link first; if it won't load, the bot's own photo.
  const src = [productPhoto(card), card.photo].find((p) => p && !failed.includes(p))
  const picture = src ? imageUrl(src) : undefined
  const store = card.store || hostOf(card.url)
  const origin = originOf(card.url)
  const hidden = !!card.found && !picture // the text says the rest; only a photo adds something (foundItems)
  useEffect(() => { if (!hidden) onPhoto?.() }, [hidden]) // eslint-disable-line react-hooks/exhaustive-deps
  if (hidden) return null
  return (
    <Pressable onPress={() => { if (card.url) { haptic('selection'); Linking.openURL(card.url).catch(() => openLink(card.url!)) } }}
      onLongPress={onReply ? () => { haptic('selection'); onReply(given) } : undefined}
      style={({ pressed }) => [s.tile, pressed && s.pressed]} accessibilityRole="button"
      accessibilityLabel={[card.name, card.price, store].filter(Boolean).join(', ')}>
      <View style={s.tilePhoto}>
        {picture ? <Image key={src} source={{ uri: picture }} style={s.tileImage} contentFit="contain" transition={150} onError={() => setFailed((f) => [...f, src!])} />
          : loading ? <ActivityIndicator color="#9a9a9a" /> : <Icon name="bag" size={26} color="#9a9a9a" />}
      </View>
      <Text style={s.tileName} numberOfLines={2}>{card.name}</Text>
      {!!card.price && <Text style={s.tilePrice}>{card.price}</Text>}
      {!!store && (
        <View style={s.tileStore}>
          {!!origin && !hub.demo && <Image source={{ uri: hub.media(`/api/site-icon?origin=${encodeURIComponent(origin)}`) }} style={s.tileIcon} />}
          <Text style={s.sub} numberOfLines={1}>{store}</Text>
        </View>
      )}
      {!!card.note && <Text style={[s.sub, { color: colors.text3 }]} numberOfLines={2}>{card.note}</Text>}
    </Pressable>
  )
}

/** A reply's products side by side in a row that scrolls sideways, like ChatGPT's shopping results. */
export function ProductCarousel({ cards, onReply }: { cards: ProductData[]; onReply?: (card: ProductData) => void }) {
  const s = useStyles()
  const { width: screen } = useWindowDimensions()
  const [photo, setPhoto] = useState(false)
  const empty = !photo && cards.every((c) => c.found) // no row of nothing while the hub looks for the photos
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[s.carousel, { width: Math.min(screen - 24, 560) }, empty && { display: 'none' }]}
      contentContainerStyle={s.carouselRow} decelerationRate="fast" snapToInterval={TILE_W + 12} snapToAlignment="start">
      {cards.map((c, i) => <ProductTile key={`${i}-${c.url ?? c.name}`} card={c} onReply={onReply} onPhoto={() => setPhoto(true)} />)}
    </ScrollView>
  )
}

/** A drive from A to B in the Apple Maps style: the road drawn on a dark map, a start dot and an end pin, the drive
 *  time and distance, then Directions (Apple Maps), Google Maps (avoiding tolls when asked) and Waze in one tap. */
function RouteCard({ card }: { card: Extract<RichCard, { kind: 'route' }> }) {
  const colors = useColors()
  const s = useStyles()
  const c = useFilled(card)
  const { width: screen } = useWindowDimensions()
  const boxW = Math.min(screen - 48, 520)
  const links = routeLinks(c)
  const pts = c.path && c.path.length > 1 ? c.path : c.a && c.b ? [c.a, c.b] : null
  const frame = pts ? mapFrame(pts, boxW, MAP_H) : null
  const line = frame && pts ? pts.map((p) => { const q = frame.at(p); return `${q.x},${q.y}` }).join(' ') : ''
  const start = frame && pts ? frame.at(pts[0]!) : null
  const end = frame && pts ? frame.at(pts[pts.length - 1]!) : null
  return (
    <View style={s.card}>
      <Pressable onPress={() => { haptic('selection'); openApp(links[0]!) }} accessibilityRole="button" accessibilityLabel={`Directions from ${c.from} to ${c.to}`}
        style={[s.mapBox, { height: MAP_H }]}>
        {frame ? (
          <>
            {frame.tiles.map((t) => (
              <View key={t.url} style={{ position: 'absolute', left: t.left, top: t.top, width: 256, height: 256 }}>
                <Image source={{ uri: imageUrl(t.url) }} style={s.fill} />
                <Image source={{ uri: imageUrl(mapLabels(t.url)) }} style={StyleSheet.absoluteFill} />
              </View>
            ))}
            <Svg width={boxW} height={MAP_H} style={StyleSheet.absoluteFill} pointerEvents="none">
              <Polyline points={line} fill="none" stroke="#fff" strokeWidth={8} strokeLinejoin="round" strokeLinecap="round" opacity={0.9} />
              <Polyline points={line} fill="none" stroke="#0a84ff" strokeWidth={5} strokeLinejoin="round" strokeLinecap="round" />
              {start && <Circle cx={start.x} cy={start.y} r={7} fill="#fff" stroke="#0a84ff" strokeWidth={4} />}
              {end && <Circle cx={end.x} cy={end.y - 22} r={13} fill="#ff3b30" stroke="#fff" strokeWidth={2.5} />}
              {end && <Path d={`M${end.x - 5} ${end.y - 10} L${end.x} ${end.y} L${end.x + 5} ${end.y - 10} Z`} fill="#fff" />}
            </Svg>
            <Text style={s.credit}>Esri, Maxar, Earthstar Geographics, OpenStreetMap, OSRM</Text>
          </>
        ) : <View style={s.empty}><ActivityIndicator color={colors.text3} /></View>}
      </Pressable>
      <View style={s.mapBody}>
        <Text style={s.placeName} numberOfLines={2}>{c.from} {'→'} {c.to}</Text>
        <Text style={s.sub}>{routeSummary(c)}{/toll/i.test(c.avoid ?? '') ? ' · toll-free option in Google Maps' : ''}</Text>
        {!!c.note && <Text style={s.sub} numberOfLines={2}>{c.note}</Text>}
        <View style={s.appRow}>
          {links.map((l, i) => (
            <Pressable key={l.id} onPress={() => { haptic('selection'); openApp(l) }} accessibilityRole="button" accessibilityLabel={l.label}
              style={({ pressed }) => [s.appBtn, i === 0 && s.appPrimary, pressed && s.pressed]}>
              {i === 0 && <Icon name="car.fill" size={14} color="#fff" />}
              <Text style={[s.appBtnText, i === 0 && { color: '#fff' }]} numberOfLines={1}>{l.id === 'google' ? 'Google Maps' : l.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  )
}

/** One of the owner's Shortcuts, run with one tap. iOS opens Shortcuts, runs it and comes back to Ghost Bot. */
function ShortcutCard({ card }: { card: Extract<RichCard, { kind: 'shortcut' }> }) {
  const s = useStyles()
  const run = () => {
    haptic('light')
    Linking.openURL(shortcutUrl(card)).catch(() => Alert.alert('Shortcuts is not available', 'Install the Shortcuts app from the App Store, then try again.'))
  }
  return (
    <View style={[s.card, s.row, s.shortcut]}>
      <View style={s.shortcutIcon}><Icon name="bolt.fill" size={20} color="#fff" /></View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.title} numberOfLines={2}>{card.name}</Text>
        <Text style={s.sub} numberOfLines={2}>{card.note || (card.input ? `Shortcut · ${card.input}` : 'Shortcut')}</Text>
      </View>
      <Pressable onPress={run} style={({ pressed }) => [s.runBtn, pressed && s.pressed]} accessibilityRole="button" accessibilityLabel={`Run shortcut ${card.name}`}>
        <Text style={s.runText}>Run</Text>
      </Pressable>
    </View>
  )
}

export function RichCards({ cards }: { cards: RichCard[] }) {
  const s = useStyles()
  const { width: screen } = useWindowDimensions()
  if (!cards.length) return null
  return (
    <View style={[s.list, { width: Math.min(screen - 48, 520) }]}>
      {cards.map((c, i) => c.kind === 'map' ? <MapCard key={i} card={c} /> : c.kind === 'music' ? <MusicCard key={i} card={c} />
        : c.kind === 'route' ? <RouteCard key={i} card={c} /> : c.kind === 'shortcut' ? <ShortcutCard key={i} card={c} /> : <ProductCarousel key={i} cards={[c]} />)}
    </View>
  )
}

const pageName = (name: string) => {
  const base = name.replace(/\.html?$/i, '').replace(/[-_]+/g, ' ').trim()
  return base ? base[0]!.toUpperCase() + base.slice(1) : 'Page'
}

/** A page a bot made, like Grok's Pages: the top of the page live, its title, tap to open it full size.
 *  The bot edits the same file when asked; the preview reloads when the file changed (checked every 15 s). */
export function PageCard({ file }: { file: { url: string; name: string; mime?: string } }) {
  return isPageDoc(file.name) ? <DocPageCard file={file} /> : <HtmlPageCard file={file} app={isPageApp(file.name)} />
}

/** A page in the new format: the preview is drawn from the page itself and follows the bot's edits. */
function DocPageCard({ file }: { file: { url: string; name: string } }) {
  const s = useStyles()
  const { width: screen } = useWindowDimensions()
  const width = Math.min(screen - 48, 560)
  const { page, error } = usePage(file.url, 15000)
  const title = page?.title ?? pageName(file.name.replace(/\.page\.json$/i, ''))
  return (
    <Pressable onPress={() => { haptic('selection'); openFile({ url: file.url, name: file.name, mime: 'application/json' }) }} style={({ pressed }) => [s.card, s.page, { width }, pressed && s.pressed]}
      accessibilityRole="button" accessibilityLabel={`Open page: ${title}`}>
      <View style={s.pagePreview} pointerEvents="none">
        {page ? <PagePreview page={page} /> : <View style={s.empty}>{error ? <Text style={s.sub}>{error}</Text> : <DocIcon kind="page" size={44} />}</View>}
      </View>
      <View style={s.pageFoot}>
        <DocIcon kind="page" size={34} />
        <View style={{ flex: 1 }}>
          <Text style={s.title} numberOfLines={1}>{title}</Text>
          <Text style={s.sub}>Page</Text>
        </View>
      </View>
    </Pressable>
  )
}

function HtmlPageCard({ file, app }: { file: { url: string; name: string; mime?: string }; app?: boolean }) {
  const s = useStyles()
  // A web view has no width of its own, so in the chat column it shrank to a sliver (Owner, 2026-11-21): size it to the screen.
  const { width: screen } = useWindowDimensions()
  const width = Math.min(screen - 48, 560)
  const [title, setTitle] = useState(pageFileTitle(file.name))
  const [version, setVersion] = useState('')
  useEffect(() => {
    let live = true
    let previous = ''
    const check = async () => {
      if (AppState.currentState !== 'active') return
      try {
        const r = await fetch(file.url, { cache: 'no-store' })
        const stamp = r.headers.get('last-modified') ?? r.headers.get('etag') ?? ''
        const text = await r.text()
        const found = app ? pageAppTitle(text) : /<title[^>]*>([^<]{1,120})<\/title>/i.exec(text)?.[1]?.trim()
        if (!live) return
        if (found) setTitle(found)
        if (previous && stamp && stamp !== previous) setVersion(stamp)
        previous = stamp
      } catch { /* keep the last preview */ }
    }
    void check()
    const t = setInterval(() => void check(), 15000)
    return () => { live = false; clearInterval(t) }
  }, [file.url, app])
  const base = app ? pageViewUrl(file.url) : file.url
  const src = version ? `${base}${base.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}` : base
  return (
    <Pressable onPress={() => { haptic('selection'); openFile({ url: file.url, name: file.name, mime: app ? 'text/plain' : 'text/html' }) }} style={({ pressed }) => [s.card, s.page, { width }, pressed && s.pressed]}
      accessibilityRole="button" accessibilityLabel={`Open page: ${title}`}>
      <View style={s.pagePreview} pointerEvents="none">
        {WebView ? <WebView key={src} source={{ uri: src }} style={s.web} scrollEnabled={false} originWhitelist={['*']} javaScriptEnabled />
          : <View style={s.empty}><DocIcon kind="page" size={44} /></View>}
      </View>
      <View style={s.pageFoot}>
        <DocIcon kind="page" size={34} />
        <View style={{ flex: 1 }}>
          <Text style={s.title} numberOfLines={1}>{title}</Text>
          <Text style={s.sub}>Page</Text>
        </View>
      </View>
    </Pressable>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  list: { gap: 8, marginTop: 4, alignSelf: 'stretch' },
  card: { borderRadius: 20, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth * 2, borderColor: colors.groupLine, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', paddingRight: 14 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  media: { width: '100%', aspectRatio: 16 / 9, backgroundColor: colors.surface2 },
  carousel: { marginTop: 4, flexGrow: 0 },
  carouselRow: { gap: 12, paddingRight: 12 },
  tile: { width: TILE_W, gap: 2 },
  tilePhoto: { width: TILE_W, height: TILE_W, borderRadius: 16, backgroundColor: '#f3f3f3', overflow: 'hidden', alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  tileImage: { width: TILE_W - 24, height: TILE_W - 24 },
  tileName: { color: colors.text, fontSize: 15, fontFamily: font.medium ?? font.text, fontWeight: '600', lineHeight: 19 },
  tilePrice: { color: colors.text, fontSize: 15, fontFamily: font.text, fontWeight: '500' },
  tileStore: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  tileIcon: { width: 14, height: 14, borderRadius: 3 },
  fill: { width: '100%', height: '100%' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 14, paddingTop: 11, paddingBottom: 12, gap: 3 },
  mapBox: { width: '100%', overflow: 'hidden', backgroundColor: colors.group, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  pin: { position: 'absolute', alignItems: 'center', width: 34 },
  pinHead: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#ff3b30', borderWidth: 2.5, borderColor: '#fff', alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } },
  pinTip: { width: 0, height: 0, marginTop: -1, borderLeftWidth: 5, borderRightWidth: 5, borderTopWidth: 7, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: '#fff' },
  pinDot: { width: 6, height: 3, borderRadius: 3, marginTop: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  placeName: { color: colors.text, fontSize: 18, fontFamily: font.semibold ?? font.medium ?? font.text, fontWeight: '600' },
  appPrimary: { backgroundColor: colors.actionBlue, flex: 1.3 },
  credit: { position: 'absolute', right: 8, bottom: 5, fontSize: 9, color: colors.onMedia, backgroundColor: 'rgba(0,0,0,0.78)', paddingHorizontal: 3, borderRadius: 3, overflow: 'hidden' },
  mapBody: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14, gap: 4 },
  appRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  appBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 38, borderRadius: 19, backgroundColor: colors.control },
  appBtnText: { color: colors.text, fontSize: 14, fontFamily: font.medium ?? font.text },
  placeBody: { paddingBottom: 20 },
  placeActions: { flexWrap: 'wrap' },
  placeBtn: { flexBasis: 88, height: 'auto', minHeight: 38, paddingHorizontal: 8, paddingVertical: 7 },
  placePrimary: { flexBasis: 110 },
  placeBtnText: { flexShrink: 1, textAlign: 'center' },
  title: { color: colors.text, fontSize: 16, fontFamily: font.medium ?? font.text, fontWeight: '600' },
  sub: { color: colors.text3, fontSize: 14, fontFamily: font.text },
  art: { width: 76, height: 76, margin: 10, marginRight: 0, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center' },
  play: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  page: { marginTop: 4 },
  shortcut: { paddingVertical: 12, paddingLeft: 12, gap: 12 },
  shortcutIcon: { width: 44, height: 44, borderRadius: 11, backgroundColor: '#c644fc', alignItems: 'center', justifyContent: 'center' },
  runBtn: { paddingHorizontal: 18, height: 34, borderRadius: 17, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  runText: { color: colors.onPrimary, fontSize: 15, fontFamily: font.medium ?? font.text, fontWeight: '600' },
  pagePreview: { height: 260, backgroundColor: colors.codeBg, overflow: 'hidden' },
  web: { flex: 1, backgroundColor: colors.codeBg },
  pageFoot: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.control },
}))
