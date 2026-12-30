/** Settings > What the bots know, on the iPhone: the shared knowledge pages on the PC, newest first.
 *  Read only, like the PC's list in Settings > Memory. A page opens in the file viewer. */
import { useState } from 'react'
import { StyleSheet, Text } from 'react-native'
import { SkeletonRows } from '../../components/Skeleton'
import { hub } from '../../lib/hub'
import { Sheet } from '../../components/SheetHeader'
import { Card, Row } from '../../components/Grouped'
import { router, useFocusEffect } from 'expo-router'
import { useCallback } from 'react'
import { useColors, themedStyles } from '../../theme'
import { pageDetail, type KnowledgePage } from '@shared/lib/knowledge'

export default function Memory() {
  const colors = useColors()
  const s = useStyles()
  const [pages, setPages] = useState<KnowledgePage[] | null>(null)
  const [error, setError] = useState('')
  // Reloads when you come back from a page you edited or deleted.
  useFocusEffect(useCallback(() => {
    hub.rest<{ pages: KnowledgePage[] }>('/api/knowledge').then((d) => setPages(d.pages ?? [])).catch((e) => setError((e as Error).message))
  }, []))
  return (
    <Sheet title="What the bots know" contentStyle={s.content}>
      <Text style={s.hint}>Details your bots saved for later: bookings, dates, names, numbers and decisions. Every bot reads these pages before it answers. Tap a page to fix or delete a line.</Text>
      {error ? <Text style={s.error}>{error}</Text> : !pages ? <SkeletonRows face={0} /> : pages.length ? (
        <Card>
          {pages.map((p) => (
            <Row key={p.name} title={p.title} subtitle={pageDetail(p)}
              onPress={() => router.push({ pathname: '/settings/memory-page', params: { name: p.name, title: p.title } })} />
          ))}
        </Card>
      ) : <Text style={s.hint}>No pages yet. Bots add them when they learn something you may need again.</Text>}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 14 },
  hint: { color: colors.text2, fontSize: 15, lineHeight: 21 },
  error: { color: colors.warn, fontSize: 15 },
  spin: { marginTop: 24 },
}))
