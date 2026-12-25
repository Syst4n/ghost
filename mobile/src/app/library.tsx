/** A bot's Library: the pages it made and the photos and files you sent it, newest first, with the same
 *  filters as the PC (All, Pages, Media, Files). Pages open in the page viewer.
 *  A full-height page sheet (2026-11-18): as a half-height form sheet its X didn't respond on the iPhone. */
import { useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Image } from 'expo-image'
import { useLocalSearchParams } from 'expo-router'
import { openFile } from '../components/openFile'
import type { LibraryItem } from '@shared/types'
import { useGroove } from '../lib/store'
import { SkeletonRows } from '../components/Skeleton'
import { hub } from '../lib/hub'
import { shortWhen } from '../lib/when'
import { Sheet } from '../components/SheetHeader'
import { DocIcon } from '../components/DocIcon'
import { PressScale } from '../components/Motion'
import { Chips } from '../components/Chips'
import { fileKind, pageFileTitle } from '@shared/lib/files'
import { useColors, themedStyles } from '../theme'

type Filter = 'all' | 'tools' | 'pages' | 'media' | 'files'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'tools', label: 'Tools' }, { id: 'pages', label: 'Pages' }, { id: 'media', label: 'Media' }, { id: 'files', label: 'Files' },
]
const isPage = (i: LibraryItem) => fileKind(i.name, i.mime) === 'page'
const isMedia = (i: LibraryItem) => ['image', 'audio', 'video'].includes(fileKind(i.name, i.mime))
const MATCH: Record<Filter, (i: LibraryItem) => boolean> = {
  all: () => true, tools: (i) => i.source === 'tool', pages: (i) => isPage(i) && i.source !== 'tool', media: isMedia, files: (i) => !isPage(i) && !isMedia(i),
}
const EMPTY: Record<Filter, string> = {
  tools: 'This bot has no mini tools yet.',
  all: 'Nothing here yet. Pages this bot makes and photos and files you send it show up here.',
  pages: 'No pages yet. Ask this bot for a report, plan or tracker and it shows up here.',
  media: 'No photos, videos or audio yet.',
  files: 'No files yet.',
}

const size = (n?: number) => !n ? '' : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`

export default function Library() {
  const colors = useColors()
  const s = useStyles()
  const { profile } = useLocalSearchParams<{ profile: string }>()
  const bot = useGroove((s) => s.bots.find((b) => b.profile === profile))
  const items = useGroove((s) => s.library[profile])
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const shown = useMemo(() => items?.filter(MATCH[filter]).sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0)), [items, filter])
  useEffect(() => {
    setError('')
    void useGroove.getState().loadLibrary(profile, true).catch((e: Error) => setError(e.message))
  }, [profile])
  return (
    <Sheet title={`${bot?.name ?? 'Bot'}'s Library`} contentStyle={s.content}
      below={<Chips items={FILTERS} value={filter} onChange={setFilter} />}>
      {!items && !error && <SkeletonRows round={false} style={{ marginTop: 8 }} />}
      {!!error && <Text style={s.empty}>{error}</Text>}
      {shown?.map((it) => (
        <PressScale key={it.id} style={s.row} onPress={() => { if (it.url) openFile({ url: hub.media(it.url), name: it.name, mime: it.mime }) }} accessibilityRole="button" accessibilityLabel={it.name}>
          {it.mime.startsWith('image/') && it.url ? (
            <Image source={{ uri: hub.media(it.url) }} style={s.thumb} contentFit="cover" />
          ) : (
            <View style={[s.thumb, s.docThumb]}><DocIcon name={it.name} mime={it.mime} size={36} /></View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>{isPage(it) && it.source !== 'sent' ? pageFileTitle(it.name) : it.name}</Text>
            <Text style={s.meta}>{[it.source === 'tool' ? 'Mini tool' : it.source === 'sent' ? 'You sent' : isPage(it) ? 'Page' : 'Made by the bot', size(it.size), it.ts ? shortWhen(it.ts) : ''].filter(Boolean).join(' · ')}</Text>
          </View>
        </PressScale>
      ))}
      {shown && !shown.length && <Text style={s.empty}>{EMPTY[filter]}</Text>}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { paddingBottom: 40 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 10 },
  thumb: { width: 48, height: 48, borderRadius: 12, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  docThumb: { backgroundColor: 'transparent' },
  name: { color: colors.text, fontSize: 17 },
  meta: { color: colors.text3, fontSize: 13.5, marginTop: 2 },
  empty: { color: colors.text3, textAlign: 'center', marginTop: 50, fontSize: 15, paddingHorizontal: 40 },
}))
