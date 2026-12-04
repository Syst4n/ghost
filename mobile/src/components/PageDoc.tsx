/**
 * A bot's page drawn natively from its `.page.json` (shared lib/page.ts), the way Grok Bot's pages look on the
 * iPhone: big title, lead paragraph, section headings, number tiles in two columns, bar rows in a rounded box,
 * tables that scroll sideways, callouts. Nothing runs in a web view, so pages open instantly and work in every build.
 * The open page reloads every few seconds, so when the bot edits the page the change appears in place.
 * PC twin: app/src/components/PageDoc.tsx.
 */
import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'
import { Image } from 'expo-image'
import { barFill, columnAlign, parsePage, LIGHT_TONE_COLOR, TONE_COLOR, type PageBlock, type PageDoc } from '@shared/lib/page'
import { cardImage } from '@shared/lib/cards'
import { hub } from '../lib/hub'
import { Markdown } from './Markdown'
import { openLink } from './Links'
import { useColors, themedStyles } from '../theme'


export function usePage(url: string, everyMs = 5000) {
  const [page, setPage] = useState<PageDoc | null>(null)
  const [error, setError] = useState('')
  const last = useRef('')
  useEffect(() => {
    let live = true
    const load = async () => {
      try {
        const r = await fetch(url, { cache: 'no-store' })
        if (!r.ok) throw new Error(String(r.status))
        const text = await r.text()
        if (!live || text === last.current) return
        last.current = text
        const doc = parsePage(text)
        if (doc) { setPage(doc); setError('') } else setError('This page could not be read.')
      } catch {
        if (live && !last.current) setError('This page could not be loaded. It may have been moved or deleted.')
      }
    }
    void load()
    const t = setInterval(() => void load(), everyMs)
    return () => { live = false; clearInterval(t) }
  }, [url, everyMs])
  return { page, error }
}

const pic = (url: string) => (hub.demo ? url : cardImage(url, (p) => hub.media(p), (p) => hub.localFile(p)) ?? url)

/** The whole page in a scroll view. `top` leaves room for the floating sheet header; `onTitle` gets the title once
 *  the big one has scrolled under the header, so the header can show it (Grok's pages do this). */
export function PageDocView({ page, top, bottom, onTitle }: { page: PageDoc; top: number; bottom: number; onTitle?: (t: string) => void }) {
  const colors = useColors()
  const s = useStyles()
  const titleEnd = useRef(0)
  const shown = useRef(false)
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const past = e.nativeEvent.contentOffset.y > titleEnd.current - 10
    if (past !== shown.current) { shown.current = past; onTitle?.(past ? page.title : '') }
  }
  return (
    <ScrollView contentContainerStyle={[s.page, { paddingTop: top, paddingBottom: bottom }]} onScroll={onScroll} scrollEventThrottle={32}
      scrollIndicatorInsets={{ top }}>
      <Text style={s.title} selectable onLayout={(e) => { titleEnd.current = e.nativeEvent.layout.y + e.nativeEvent.layout.height - top }}>{page.title}</Text>
      {page.intro ? <Markdown text={page.intro} color={colors.text} /> : null}
      {page.blocks.map((b, i) => <Block key={i} block={b} />)}
      {page.updated ? <Text style={s.updated}>Updated {page.updated}</Text> : null}
    </ScrollView>
  )
}

/** The top of the page, for the chat card. */
export function PagePreview({ page }: { page: PageDoc }) {
  const s = useStyles()
  const stats = page.blocks.find((b): b is Extract<PageBlock, { type: 'stats' }> => b.type === 'stats')
  return (
    <View style={s.preview}>
      <Text style={s.previewTitle} numberOfLines={2}>{page.title}</Text>
      {page.intro ? <Text style={s.previewIntro} numberOfLines={4}>{page.intro.replace(/[*_`#>]/g, '')}</Text> : null}
      {stats ? (
        <View style={[s.stats, { marginTop: 14, rowGap: 10 }]}>
          {stats.items.slice(0, 4).map((it, i) => (
            <View key={i} style={s.stat}>
              <Text style={[s.statValue, { fontSize: 19 }]} numberOfLines={1}>{it.value}</Text>
              <Text style={[s.statLabel, { fontSize: 12, marginTop: 2 }]} numberOfLines={1}>{it.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  )
}

function Block({ block: b }: { block: PageBlock }) {
  const colors = useColors()
  const s = useStyles()
  switch (b.type) {
    case 'heading': return <Text style={s.h2} selectable>{b.text}</Text>
    case 'text': return <View style={s.gap}><Markdown text={b.text} color={colors.text} /></View>
    case 'stats':
      return (
        <View style={s.stats}>
          {b.items.map((it, i) => (
            <View key={i} style={s.stat}>
              <Text style={[s.statValue, it.tone && it.tone !== 'default' ? { color: (colors.scheme === 'light' ? LIGHT_TONE_COLOR : TONE_COLOR)[it.tone] } : null]} selectable adjustsFontSizeToFit numberOfLines={1}>{it.value}</Text>
              <Text style={s.statLabel}>{it.label}</Text>
              {it.note ? <Text style={s.statNote}>{it.note}</Text> : null}
            </View>
          ))}
        </View>
      )
    case 'bars':
      return (
        <View style={s.box}>
          {b.title ? <Text style={s.boxTitle}>{b.title}</Text> : null}
          {b.items.map((it, i) => (
            <View key={i} style={s.bar}>
              <Text style={s.barLabel} numberOfLines={1}>{it.label}</Text>
              <View style={s.track}><View style={[s.fill, { width: `${barFill(it, b.items) * 100}%`, backgroundColor: TONE_COLOR[it.tone ?? 'default'] }]} /></View>
              <View style={s.barValue}>
                <Text style={s.barText}>{it.note ?? it.display ?? it.value.toLocaleString()}</Text>
                {it.note ? <Text style={s.barSub}>{it.display ?? it.value.toLocaleString()}</Text> : null}
              </View>
            </View>
          ))}
        </View>
      )
    case 'table': {
      const n = Math.max(b.columns.length, ...b.rows.map((r) => r.length))
      // Each column as wide as its longest cell, within limits; the table scrolls sideways when it is wider.
      const widths = Array.from({ length: n }, (_, c) =>
        Math.min(260, Math.max(64, 32 + 8.4 * Math.max((b.columns[c] ?? '').length, ...b.rows.map((r) => (r[c] ?? '').length)))))
      return (
        <View style={s.gap}>
          {b.title ? <Text style={s.boxTitle}>{b.title}</Text> : null}
          <View style={s.tableBox}>
            <ScrollView horizontal showsHorizontalScrollIndicator bounces={false}>
              <View>
                {b.columns.length ? <Row cells={b.columns} widths={widths} table={b} head /> : null}
                {b.rows.map((r, i) => <Row key={i} cells={r} widths={widths} table={b} last={i === b.rows.length - 1} />)}
              </View>
            </ScrollView>
          </View>
        </View>
      )
    }
    case 'callout':
      return (
        <View style={[s.callout, { borderLeftColor: TONE_COLOR[b.tone ?? 'info'] }]}>
          {b.title ? <Text style={s.calloutTitle}>{b.title}</Text> : null}
          <Markdown text={b.text} color={colors.text} />
        </View>
      )
    case 'list':
      return (
        <View style={[s.gap, { gap: 6 }]}>
          {b.items.map((t, i) => (
            <View key={i} style={s.li}>
              <Text style={s.bullet}>{b.ordered ? `${i + 1}.` : '•'}</Text>
              <View style={{ flex: 1 }}><Markdown text={t} color={colors.text} /></View>
            </View>
          ))}
        </View>
      )
    case 'checklist':
      return (
        <View style={[s.gap, { gap: 4 }]}>
          {b.items.map((t, i) => (
            <View key={i} style={s.check}>
              <View style={[s.tick, t.done && s.tickOn]}>{t.done ? <Text style={s.tickMark}>✓</Text> : null}</View>
              <Text style={[s.checkText, t.done && s.checkDone]}>{t.text}</Text>
            </View>
          ))}
        </View>
      )
    case 'links':
      return (
        <View style={[s.gap, { gap: 8 }]}>
          {b.items.map((l, i) => (
            <Pressable key={i} onPress={() => openLink(l.url)} style={({ pressed }) => [s.link, pressed && { opacity: 0.7 }]} accessibilityRole="link">
              <Text style={s.linkText} numberOfLines={1}>{l.label}</Text>
              {l.note ? <Text style={s.statNote} numberOfLines={1}>{l.note}</Text> : null}
            </Pressable>
          ))}
        </View>
      )
    case 'image':
      return (
        <View style={s.gap}>
          <Image source={{ uri: pic(b.url) }} style={s.image} contentFit="cover" transition={150} />
          {b.caption ? <Text style={s.statNote}>{b.caption}</Text> : null}
        </View>
      )
    case 'divider': return <View style={s.hr} />
  }
}

function Row({ cells, widths, table, head, last }: { cells: string[]; widths: number[]; table: Extract<PageBlock, { type: 'table' }>; head?: boolean; last?: boolean }) {
  const s = useStyles()
  return (
    <View style={[s.tr, !last && s.trLine]}>
      {widths.map((w, c) => (
        <Text key={c} selectable numberOfLines={2}
          style={[s.td, { width: w, textAlign: columnAlign(table, c) }, c > 0 && s.tdLine, head && s.th]}>{cells[c] ?? ''}</Text>
      ))}
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  page: { paddingHorizontal: 20 },
  title: { color: colors.text, fontSize: 32, lineHeight: 38, fontWeight: '700', marginTop: 6, marginBottom: 16 },
  h2: { color: colors.text, fontSize: 26, lineHeight: 32, fontWeight: '700', marginTop: 38, marginBottom: 12 },
  gap: { marginVertical: 8 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 30, marginBottom: 6, rowGap: 22 },
  stat: { width: '50%', paddingRight: 12 },
  statValue: { color: colors.text, fontSize: 28, fontWeight: '500', fontVariant: ['tabular-nums'] },
  statLabel: { color: colors.text2, fontSize: 15, marginTop: 6 },
  statNote: { color: colors.text3, fontSize: 13, marginTop: 2 },
  box: { marginVertical: 12, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20, borderWidth: 1, borderColor: colors.groupLine },
  boxTitle: { color: colors.text2, fontSize: 15, fontWeight: '600', marginBottom: 6 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  barLabel: { width: '36%', color: colors.text2, fontSize: 15 },
  track: { flex: 1, height: 8, borderRadius: 8, backgroundColor: colors.control, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 8 },
  barValue: { minWidth: 62, alignItems: 'flex-end' },
  barText: { color: colors.text, fontSize: 15, fontVariant: ['tabular-nums'] },
  barSub: { color: colors.text3, fontSize: 13, marginTop: 3, fontVariant: ['tabular-nums'] },
  tableBox: { borderRadius: 20, borderWidth: 1, borderColor: colors.groupLine, overflow: 'hidden' },
  tr: { flexDirection: 'row' },
  trLine: { borderBottomWidth: 1, borderColor: colors.groupLine },
  td: { color: colors.text, fontSize: 16, paddingHorizontal: 14, paddingVertical: 13, fontVariant: ['tabular-nums'] },
  tdLine: { borderLeftWidth: 1, borderColor: colors.groupLine },
  th: { fontWeight: '500' },
  callout: { marginVertical: 10, paddingVertical: 10, paddingHorizontal: 14, borderLeftWidth: 3, borderRadius: 10, backgroundColor: colors.surface },
  calloutTitle: { color: colors.text, fontSize: 15, fontWeight: '600', marginBottom: 2 },
  li: { flexDirection: 'row', gap: 8 },
  bullet: { color: colors.text2, fontSize: 16, lineHeight: 24, minWidth: 14 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5 },
  tick: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: colors.actionBlue, borderColor: colors.actionBlue },
  tickMark: { color: '#fff', fontSize: 13, fontWeight: '700' },
  checkText: { flex: 1, color: colors.text, fontSize: 16 },
  checkDone: { color: colors.text3, textDecorationLine: 'line-through' },
  link: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.groupLine },
  linkText: { color: colors.link, fontSize: 16 },
  image: { width: '100%', aspectRatio: 16 / 10, borderRadius: 16, backgroundColor: colors.surface2 },
  hr: { height: 1, backgroundColor: colors.groupLine, marginVertical: 24 },
  updated: { color: colors.text4, fontSize: 13, marginTop: 34 },
  preview: { flex: 1, padding: 16, backgroundColor: colors.codeBg },
  previewTitle: { color: colors.text, fontSize: 20, lineHeight: 25, fontWeight: '700' },
  previewIntro: { color: colors.text2, fontSize: 13, lineHeight: 18, marginTop: 8 },
}))
