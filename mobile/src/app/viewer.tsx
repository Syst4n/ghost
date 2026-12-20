/**
 * Files open inside the app: photos (pinch to zoom), Markdown and text, JSON, spreadsheets (CSV, TSV, Excel
 * with sheet tabs), and with the web view in the build, HTML pages and PDFs. Video and audio open in the in-app
 * Safari sheet, which plays them. The header has Download (share sheet: Save to Files, Save Image) and Safari.
 */
import { type ComponentRef, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Share, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { isPageApp, isPageDoc, pageAppTitle, pageText, pageViewUrl } from '@shared/lib/page'
import { pageFileTitle } from '@shared/lib/files'
import { PageDocView, usePage } from '../components/PageDoc'
import { useLocalSearchParams } from 'expo-router'
import { Image } from 'expo-image'
import { extOf, fileKind } from '@shared/lib/files'
import { columnName, isTable, loadTable, type Sheet } from '@shared/lib/tables'
import { Markdown } from '../components/Markdown'
import { LinearGradient } from 'expo-linear-gradient'
import { SHEET_HEAD, SheetHeader } from '../components/SheetHeader'
import { GlassButton } from '../components/GlassButton'
import { openLink } from '../components/Links'
import { hasWebView, saveFile } from '../components/openFile'
import { useColors, themedStyles } from '../theme'

const PHONE_ROWS = 400
const WebView = hasWebView ? (require('react-native-webview') as typeof import('react-native-webview')).WebView : null

export default function Viewer() {
  const colors = useColors()
  const s = useStyles()
  const { url = '', name = 'File', mime = '', list = '', at = '0' } = useLocalSearchParams<{ url: string; name: string; mime: string; list?: string; at?: string }>()
  const kind = fileKind(name, mime)
  const photos = useMemo(() => { try { const l = JSON.parse(list) as string[]; return Array.isArray(l) && l.length > 1 ? l : null } catch { return null } }, [list])
  const [page, setPage] = useState(Number(at) || 0)
  const current = photos?.[page] ?? url
  const title = photos ? `${page + 1} of ${photos.length}` : name
  if (isPageDoc(name)) return <PageScreen url={url} name={name} />
  if (isPageApp(name) && WebView) return <AppPageScreen url={url} name={name} />
  return (
    <View style={s.sheet}>
      {/* The file first and the header over it: a form sheet stretches its first scroll view to the whole sheet
          (see SheetHeader), so every viewer below leaves room at the top for the header itself. */}
      <View style={s.body}>
        {kind === 'image'
        ? photos ? <Photos list={photos} start={Number(at) || 0} onPage={setPage} /> : <Photo url={url} />
          : isTable(name) ? <Table url={url} name={name} />
          : WebView && /^(html?|pdf)$/.test(extOf(name)) ? <Page url={url} name={name} /> : <Doc url={url} name={name} />}
      </View>
      <View style={s.headBar} pointerEvents="box-none">
        <LinearGradient colors={[colors.sheet, colors.sheet, colors.sheet + '00']} locations={[0, 0.7, 1]} style={s.headFade} pointerEvents="none" />
        <SheetHeader title={title} right={
          <View style={s.headButtons}>
            <GlassButton icon="square.and.arrow.down" label="Download" onPress={() => void saveFile({ url: current, name: photos ? `Photo ${page + 1}.jpg` : name })} />
            <GlassButton icon="safari" label="Open in Safari" onPress={() => openLink(current)} />
          </View>
        } />
      </View>
    </View>
  )
}

/**
 * A bot's page (.page.json), drawn natively like Grok's pages: X and Share float over it, and the title moves into
 * the header once the big title has scrolled away. Share sends the page as text.
 */
function PageScreen({ url, name }: { url: string; name: string }) {
  const colors = useColors()
  const s = useStyles()
  const { page, error } = usePage(url)
  const insets = useSafeAreaInsets()
  const [barTitle, setBarTitle] = useState('')
  return (
    <View style={s.sheet}>
      <View style={s.body}>
        {page ? <PageDocView page={page} top={SHEET_HEAD + 20} bottom={insets.bottom + 40} onTitle={setBarTitle} />
          : error ? <Text style={s.note}>{error}</Text> : <ActivityIndicator style={s.spin} color={colors.text3} />}
      </View>
      <View style={s.headBar} pointerEvents="box-none">
        <LinearGradient colors={[colors.sheet, colors.sheet, colors.sheet + '00']} locations={[0, 0.7, 1]} style={s.headFade} pointerEvents="none" />
        <SheetHeader title={barTitle} right={
          <GlassButton icon="square.and.arrow.up" label="Share" onPress={() => {
            if (page) void Share.share({ title: page.title, message: pageText(page) })
            else void saveFile({ url, name })
          }} />
        } />
      </View>
    </View>
  )
}

/**
 * A React page (.page.tsx, Grok's way of making pages): the hub's page address draws it with the page runtime, in a
 * web view under the floating X and Share buttons. It reloads by itself when the bot edits the file (checked every
 * 4 seconds). The page has no network of its own (the hub's CSP), links open in Safari.
 */
function AppPageScreen({ url, name }: { url: string; name: string }) {
  const colors = useColors()
  const s = useStyles()
  const [version, setVersion] = useState('')
  const [title, setTitle] = useState(pageFileTitle(name))
  useEffect(() => {
    let live = true
    const check = async () => {
      try {
        const r = await fetch(url, { cache: 'no-store' })
        const stamp = r.headers.get('last-modified') ?? r.headers.get('etag') ?? ''
        const found = pageAppTitle(await r.text())
        if (!live) return
        if (found) setTitle(found)
        setVersion((v) => (v && stamp && v !== stamp ? stamp : v || stamp))
      } catch { /* keep what is shown */ }
    }
    void check()
    const t = setInterval(() => void check(), 4000)
    return () => { live = false; clearInterval(t) }
  }, [url])
  const view = pageViewUrl(url)
  const src = version ? `${view}${view.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}` : view
  if (!WebView) return null
  return (
    <View style={s.sheet}>
      <View style={s.body}>
        <WebView
          key={src}
          style={[s.page, s.appPage]}
          source={{ uri: src }}
          originWhitelist={['*']}
          javaScriptEnabled
          allowsInlineMediaPlayback
          setSupportMultipleWindows={false}
          onShouldStartLoadWithRequest={(r) => {
            if (r.url.startsWith(view.split('?')[0]!)) return true
            if (/^https?:/i.test(r.url)) { openLink(r.url); return false }
            return true
          }}
        />
      </View>
      <View style={s.headBar} pointerEvents="box-none">
        <LinearGradient colors={[colors.sheet, colors.sheet, colors.sheet + '00']} locations={[0, 0.7, 1]} style={s.headFade} pointerEvents="none" />
        <SheetHeader title="" right={
          <View style={s.headButtons}>
            <GlassButton icon="square.and.arrow.up" label="Share" onPress={() => void Share.share({ title, url: view })} />
          </View>
        } />
      </View>
    </View>
  )
}

function Photo({ url }: { url: string }) {
  const s = useStyles()
  const { width, height } = useWindowDimensions()
  return (
    <ScrollView style={{ width }} contentContainerStyle={s.center} maximumZoomScale={5} minimumZoomScale={1} centerContent
      showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false} bouncesZoom>
      <Image source={{ uri: url }} style={{ width, height: height * 0.78 }} contentFit="contain" transition={120} />
    </ScrollView>
  )
}

/** Several pictures: swipe sideways between them, pinch any one to zoom. Opens at the one tapped in the chat (also
 *  where contentOffset isn't applied, e.g. the web preview), and the "2 of 5" title follows while you swipe. */
function Photos({ list, start, onPage }: { list: string[]; start: number; onPage: (i: number) => void }) {
  const { width } = useWindowDimensions()
  const ref = useRef<ComponentRef<typeof ScrollView>>(null)
  const placed = useRef(false)
  const shown = useRef(start)
  const page = (x: number) => {
    const i = Math.max(0, Math.min(list.length - 1, Math.round(x / width)))
    if (i !== shown.current) { shown.current = i; onPage(i) }
  }
  return (
    <ScrollView ref={ref} horizontal pagingEnabled style={{ flex: 1 }} showsHorizontalScrollIndicator={false}
      contentOffset={{ x: start * width, y: 0 }}
      onContentSizeChange={(w) => { if (!placed.current && w >= (start + 1) * width) { placed.current = true; if (start > 0) ref.current?.scrollTo({ x: start * width, animated: false }) } }}
      scrollEventThrottle={32} onScroll={(e) => page(e.nativeEvent.contentOffset.x)}
      onMomentumScrollEnd={(e) => page(e.nativeEvent.contentOffset.x)}>
      {list.map((u) => <Photo key={u} url={u} />)}
    </ScrollView>
  )
}

/**
 * An HTML page or a PDF. A bot's page is loaded as text and shown with no address of its own, so its scripts
 * can't reach the hub or see the token in the file's URL (the PC frames pages the same way). Links open in Safari.
 */
function Page({ url, name }: { url: string; name: string }) {
  const colors = useColors()
  const s = useStyles()
  const html = /^html?$/.test(extOf(name))
  const [src, setSrc] = useState<string | null>(html ? null : url)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!html) return
    let live = true
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => live && setSrc(t))
      .catch(() => live && setError('This page could not be loaded. It may have been moved or deleted.'))
    return () => { live = false }
  }, [url, html])
  if (!WebView) return null
  if (error) return <Text style={s.note}>{error}</Text>
  if (src === null) return <ActivityIndicator style={s.spin} color={colors.text3} />
  return (
    <WebView
      style={s.page}
      originWhitelist={['*']}
      source={html ? { html: src, baseUrl: 'about:blank' } : { uri: src }}
      javaScriptEnabled={html}
      allowsInlineMediaPlayback
      setSupportMultipleWindows={false}
      onShouldStartLoadWithRequest={(r) => {
        if (r.navigationType === 'click' && /^https?:/i.test(r.url)) { openLink(r.url); return false }
        return true
      }}
    />
  )
}

function Doc({ url, name }: { url: string; name: string }) {
  const colors = useColors()
  const s = useStyles()
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState('')
  const ext = extOf(name)
  useEffect(() => {
    let live = true
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => live && setText(t.length > 200_000 ? `${t.slice(0, 200_000)}\n\n… (cut for display)` : t))
      .catch(() => live && setError('This file could not be loaded. It may have been moved or deleted.'))
    return () => { live = false }
  }, [url])
  const shown = useMemo(() => {
    if (text === null || ext !== 'json') return text
    try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text }
  }, [text, ext])
  if (error) return <Text style={s.note}>{error}</Text>
  if (shown === null) return <ActivityIndicator style={s.spin} color={colors.text3} />
  return (
    <ScrollView contentContainerStyle={s.doc}>
      {ext === 'md' ? <Markdown text={shown} /> : <Text style={s.mono} selectable>{shown}</Text>}
    </ScrollView>
  )
}

function Table({ url, name }: { url: string; name: string }) {
  const colors = useColors()
  const s = useStyles()
  const [sheets, setSheets] = useState<Sheet[] | null>(null)
  const [error, setError] = useState('')
  const [at, setAt] = useState(0)
  useEffect(() => {
    let live = true
    loadTable(url, name).then((t) => live && setSheets(t)).catch((e: Error) => live && setError(e.message || 'This file could not be loaded.'))
    return () => { live = false }
  }, [url, name])
  const sheet = sheets?.[Math.min(at, sheets.length - 1)]
  const rows = useMemo(() => sheet?.rows.slice(0, PHONE_ROWS) ?? [], [sheet])
  // Each column as wide as its longest value (within limits), like a spreadsheet's auto-fit.
  const widths = useMemo(() => {
    const n = rows[0]?.length ?? 0
    return Array.from({ length: n }, (_, c) => Math.min(220, Math.max(56, 18 + 7.6 * Math.max(...rows.slice(0, 200).map((r) => (r[c] ?? '').length)))))
  }, [rows])
  if (error) return <Text style={s.note}>{error}</Text>
  if (!sheets) return <ActivityIndicator style={s.spin} color={colors.text3} />
  if (!sheet || !rows.length) return <Text style={s.note}>This sheet is empty.</Text>
  const cut = sheet.cut || sheet.rows.length > rows.length
  return (
    <View style={{ flex: 1 }}>
      <ScrollView horizontal style={{ flex: 1 }} contentContainerStyle={s.tableWrap}>
        <ScrollView contentContainerStyle={{ paddingTop: SHEET_HEAD + 14, paddingBottom: 24 }}>
          <View style={s.row}>
            <Text style={[s.head, s.rowNum]} />
            {widths.map((w, c) => <Text key={c} style={[s.head, { width: w }]}>{columnName(c)}</Text>)}
          </View>
          {rows.map((row, r) => (
            <View key={r} style={s.row}>
              <Text style={[s.head, s.rowNum]}>{r + 1}</Text>
              {row.map((cell, c) => (
                <Text key={c} numberOfLines={1} selectable
                  style={[s.cell, { width: widths[c] }, r === 0 && s.first, /^-?[\d.,]+%?$/.test(cell) && s.num]}>{cell}</Text>
              ))}
            </View>
          ))}
        </ScrollView>
      </ScrollView>
      {(sheets.length > 1 || cut) && (
        <ScrollView horizontal style={s.tabs} contentContainerStyle={s.tabsIn} showsHorizontalScrollIndicator={false}>
          {sheets.length > 1 && sheets.map((t, i) => (
            <Pressable key={i} onPress={() => setAt(i)} style={[s.tab, i === at && s.tabOn]}>
              <Text style={[s.tabText, i === at && s.tabTextOn]}>{t.name}</Text>
            </Pressable>
          ))}
          {cut && <Text style={s.cut}>First {rows.length} rows. Open in Safari for the rest.</Text>}
        </ScrollView>
      )}
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.sheet },
  body: { flex: 1 },
  headBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingBottom: 10 },
  headFade: { position: 'absolute', top: 0, left: 0, right: 0, bottom: -12 },
  headButtons: { flexDirection: 'row', gap: 8 },
  page: { flex: 1, backgroundColor: '#fff', marginTop: SHEET_HEAD },
  appPage: { backgroundColor: colors.sheet },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  doc: { paddingHorizontal: 18, paddingBottom: 40, paddingTop: SHEET_HEAD + 20 },
  mono: { color: colors.text, fontFamily: 'Menlo', fontSize: 13, lineHeight: 19 },
  note: { color: colors.text3, fontSize: 15, textAlign: 'center', marginTop: SHEET_HEAD + 40, paddingHorizontal: 30 },
  spin: { marginTop: SHEET_HEAD + 40 },
  tableWrap: { paddingHorizontal: 0 },
  row: { flexDirection: 'row' },
  head: { backgroundColor: colors.surface2, color: colors.text4, fontSize: 12, textAlign: 'center', paddingVertical: 7, width: 64,
    borderRightWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.groupLine },
  rowNum: { width: 40, textAlign: 'right', paddingRight: 8 },
  cell: { color: colors.text, fontSize: 14, paddingHorizontal: 8, paddingVertical: 7,
    borderRightWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.groupLine },
  first: { fontWeight: '600' },
  num: { textAlign: 'right', fontVariant: ['tabular-nums'] },
  tabs: { flexGrow: 0, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.groupLine },
  tabsIn: { alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, paddingBottom: 28 },
  tab: { height: 32, paddingHorizontal: 14, borderRadius: 16, justifyContent: 'center' },
  tabOn: { backgroundColor: colors.pressed },
  tabText: { color: colors.text3, fontSize: 14 },
  tabTextOn: { color: colors.text, fontWeight: '600' },
  cut: { color: colors.text4, fontSize: 12, marginLeft: 6 },
}))
