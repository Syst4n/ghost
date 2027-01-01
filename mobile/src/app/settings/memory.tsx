/** Settings > What the bots know, on the iPhone: the shared knowledge pages on the PC, in groups. */
import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { SkeletonRows } from '../../components/Skeleton'
import { keptRead, read } from '../../lib/settingsReads'
import { Sheet } from '../../components/SheetHeader'
import { Card, Row } from '../../components/Grouped'
import { router, useFocusEffect } from 'expo-router'
import { useCallback } from 'react'
import { useColors, themedStyles } from '../../theme'
import { groupPages, pageDetail, type KnowledgePage } from '@shared/lib/knowledge'

export default function Memory() {
  const colors = useColors()
  const s = useStyles()
  const [pages, setPages] = useState<KnowledgePage[] | null>(() => keptRead<{ pages: KnowledgePage[] }>('/api/knowledge')?.pages ?? null)
  const [error, setError] = useState('')
  // Reloads when you come back from a page you edited or deleted.
  useFocusEffect(useCallback(() => {
    read<{ pages: KnowledgePage[] }>('/api/knowledge').then((d) => setPages(d.pages ?? [])).catch((e) => setError((e as Error).message))
  }, []))
  return (
    <Sheet title="What Bots Know" contentStyle={s.content}>
      <Text style={s.hint}>Tell any bot to remember something and it lands on one of these pages. Details tied to a date leave by themselves once it has passed. Tap a page to fix or delete a line.</Text>
      {error ? <Text style={s.error}>{error}</Text> : !pages ? <SkeletonRows face={0} /> : pages.length ? (
        groupPages(pages).map((g) => (
          <View key={g.id} style={s.group}>
            <Text style={s.head}>{g.title}</Text>
            <Text style={s.note}>{g.note}</Text>
            <Card>
              {g.pages.map((p) => (
                <Row key={p.name} title={p.title} subtitle={g.id === 'empty' ? undefined : pageDetail(p)}
                  onPress={() => router.push({ pathname: '/settings/memory-page', params: { name: p.name, title: p.title } })} />
              ))}
            </Card>
          </View>
        ))
      ) : <Text style={s.hint}>No pages yet. Bots add them when they learn something you may need again.</Text>}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 14 },
  hint: { color: colors.text2, fontSize: 15, lineHeight: 21 },
  group: { gap: 6 },
  head: { color: colors.text, fontSize: 18, fontWeight: '600', marginTop: 8, marginLeft: 4 },
  note: { color: colors.text3, fontSize: 14, marginLeft: 4, marginBottom: 4 },
  error: { color: colors.warn, fontSize: 15 },
  spin: { marginTop: 24 },
}))
