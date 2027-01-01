/** Instructions for every bot, a line each, with a few ideas to add by a tap. Saving writes them into each bot's notes on the PC. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { router } from 'expo-router'
import { RULE_IDEAS } from '@shared/lib/knowledge'
import { hub } from '../../lib/hub'
import { keepRead, keptRead, read } from '../../lib/settingsReads'
import { haptic } from '../../lib/haptics'
import { Sheet, SheetAction } from '../../components/SheetHeader'
import { Icon } from '../../components/Icon'
import { LineList } from '../../components/LineList'
import { useColors, themedStyles } from '../../theme'

export default function OwnerRules() {
  const colors = useColors()
  const s = useStyles()
  const [saved, setSaved] = useState<string[] | null>(() => keptRead<{ rules: string[] }>('/api/owner-rules')?.rules ?? null)
  const [lines, setLines] = useState<string[]>(saved ?? [])
  // What the page opened with: a fresh answer never replaces a line you are already typing.
  const shown = useRef(lines.join('\n'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    setError('')
    read<{ rules: string[] }>('/api/owner-rules').then((r) => { setSaved(r.rules ?? []); setLines((now) => (now.join('\n') === shown.current ? r.rules ?? [] : now)) }).catch((e) => setError((e as Error).message))
  }, [])
  useEffect(load, [load])
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const rules = lines.map((l) => l.trim()).filter(Boolean)
      keepRead('/api/owner-rules', await hub.rest<{ rules: string[] }>('/api/owner-rules', { rules }))
      haptic('success')
      router.back()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const ideas = RULE_IDEAS.filter((r) => !lines.includes(r))
  return (
    <Sheet title="Instructions" right={<SheetAction label="Save" onPress={() => void save()} busy={busy} disabled={!saved || lines.join('\n') === saved.join('\n')} />}>
      <Text style={s.hint}>How all bots talk and work: language, tone, times, what to avoid. One thing per line. A single bot’s job is on its own page; facts about you are in About You.</Text>
      {!saved ? (error ? <Pressable onPress={load} accessibilityRole="button"><Text style={s.again}>Try Again</Text></Pressable> : <ActivityIndicator color={colors.text3} />) : (
        <>
          <LineList lines={lines} onChange={setLines} label="Instructions for every bot" placeholder="Keep answers short." disabled={busy} />
          {ideas.length > 0 && <Text style={s.head}>Ideas</Text>}
          <View style={s.ideas}>
            {ideas.map((r) => (
              <Pressable key={r} style={s.idea} accessibilityRole="button" onPress={() => { haptic('selection'); setLines([...lines, r]) }}>
                <Icon name="plus" size={13} color={colors.text2} /><Text style={s.ideaText}>{r}</Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
      {!!error && <Text style={s.error}>{error}</Text>}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  hint: { color: colors.text3, fontSize: 14, lineHeight: 19, marginHorizontal: 4 },
  head: { color: colors.text2, fontSize: 15, fontWeight: '600', marginTop: 8, marginHorizontal: 4 },
  ideas: { gap: 8, alignItems: 'flex-start' },
  idea: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 20, backgroundColor: colors.group },
  ideaText: { color: colors.text2, fontSize: 15, flexShrink: 1 },
  again: { color: colors.text, fontSize: 15, fontWeight: '600', textAlign: 'center' },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
}))
