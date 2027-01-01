/** About you: the short facts every bot has in front of it, then your page in parts (app/src/lib/ownerAbout.ts). Same as the PC. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { router } from 'expo-router'
import { doubledFacts, joinAbout, loadAbout, saveAbout, splitAbout, type AboutPart, type OwnerAbout } from '@shared/lib/ownerAbout'
import { hub } from '../../lib/hub'
import { keepRead, keptRead, read } from '../../lib/settingsReads'
import { haptic } from '../../lib/haptics'
import { Sheet, SheetAction } from '../../components/SheetHeader'
import { Icon } from '../../components/Icon'
import { LineList } from '../../components/LineList'
import { PressScale } from '../../components/Motion'
import { useColors, themedStyles } from '../../theme'

const rest = <T,>(path: string, body?: unknown) => (body ? hub.rest<T>(path, body) : read<T>(path))
const kept = (): OwnerAbout | null => {
  const p = keptRead<{ text?: string; max?: number }>('/api/owner-profile'), f = keptRead<{ facts?: string[] }>('/api/owner-facts')
  return p && f ? { ...splitAbout(p.text ?? ''), facts: f.facts ?? [], max: p.max || 40000 } : null
}

export default function AboutYou() {
  const colors = useColors()
  const s = useStyles()
  const [about, setAbout] = useState<OwnerAbout | null>(kept)
  const [parts, setParts] = useState<AboutPart[]>(() => about?.parts ?? [])
  const [facts, setFacts] = useState<string[]>(() => about?.facts ?? [])
  const [open, setOpen] = useState(-1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Nothing is editable until both halves are read: saving an empty box after a failed read erased the profile.
  const load = useCallback(() => {
    setError('')
    loadAbout(rest).then((a) => {
      if (touched.current) return
      setAbout(a); setParts(a.parts); setFacts(a.facts)
    }, (e: Error) => setError(e.message))
  }, [])
  useEffect(load, [load])
  const changed = !!about && (joinAbout(about.head, parts) !== joinAbout(about.head, about.parts) || facts.join('\n') !== about.facts.join('\n'))
  const touched = useRef(false)
  useEffect(() => { if (changed) touched.current = true }, [changed])
  const over = about ? joinAbout(about.head, parts).length - about.max : 0
  const save = async () => {
    if (!about) return
    setBusy(true)
    setError('')
    try {
      const next = await saveAbout(hub.rest.bind(hub), about, parts, facts.filter((f) => f.trim()))
      keepRead('/api/owner-profile', { text: joinAbout(next.head, next.parts), max: next.max })
      keepRead('/api/owner-facts', { facts: next.facts })
      haptic('success')
      router.back()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const edit = (i: number, change: Partial<AboutPart>) => setParts(parts.map((p, k) => (k === i ? { ...p, ...change } : p)))
  const remove = (i: number) => {
    const go = () => { setParts(parts.filter((_, k) => k !== i)); setOpen(-1) }
    if (!parts[i]!.text.trim()) return go()
    Alert.alert(`Remove “${parts[i]!.title || 'this part'}”?`, 'It goes when you tap Save.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: go }])
  }
  return (
    <Sheet title="About You" right={<SheetAction label="Save" onPress={() => void save()} busy={busy} disabled={!changed || over > 0} />}>
      {!!error && (
        <View style={s.failed}>
          <Text style={s.error}>{error}</Text>
          {!about && <PressScale onPress={() => { haptic('selection'); load() }} style={s.retry} accessibilityRole="button" accessibilityLabel="Try again"><Text style={s.retryText}>Try again</Text></PressScale>}
        </View>
      )}
      {!about ? (error ? null : <ActivityIndicator color={colors.text3} />) : (
        <>
          <Text style={s.head}>In front of every bot</Text>
          <Text style={s.hint}>Short facts each bot sees with every message. Keep it to what matters in most chats. A bot adds a line when you tell it about yourself.</Text>
          <LineList lines={facts} onChange={setFacts} label="Facts about you" placeholder="I work from home." marks={doubledFacts(facts, parts)} mark="Looks doubled: this is already said elsewhere." disabled={busy} />
          <Text style={s.head}>Your page</Text>
          <Text style={s.hint}>The longer story. Every bot can read it.</Text>
          <View style={s.card}>
            {parts.map((p, i) => (
              <View key={i} style={s.part}>
                <Pressable style={s.partHead} accessibilityRole="button" accessibilityState={{ expanded: open === i }} onPress={() => { haptic('selection'); setOpen(open === i ? -1 : i) }}>
                  <Icon name={open === i ? 'chevron.down' : 'chevron.right'} size={14} color={colors.text3} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.title}>{p.title || 'Start of the page'}</Text>
                    {open !== i && <Text style={s.sub} numberOfLines={1}>{p.text.replace(/^[#\-\s]+/gm, '').split('\n')[0] || 'Empty'}</Text>}
                  </View>
                </Pressable>
                {open === i && (
                  <View style={s.edit}>
                    <TextInput style={s.field} value={p.title} editable={!busy} onChangeText={(t) => edit(i, { title: t })} placeholder="Title" placeholderTextColor={colors.text4} keyboardAppearance={colors.scheme} />
                    <TextInput style={[s.field, s.text]} value={p.text} editable={!busy} onChangeText={(t) => edit(i, { text: t })} multiline scrollEnabled={false} placeholder="One thing per line." placeholderTextColor={colors.text4} keyboardAppearance={colors.scheme} />
                    <Pressable onPress={() => { haptic('selection'); remove(i) }} hitSlop={8} accessibilityRole="button"><Text style={s.remove}>Remove Part</Text></Pressable>
                  </View>
                )}
              </View>
            ))}
            <Pressable style={s.partHead} accessibilityRole="button" onPress={() => { haptic('selection'); setParts([...parts, { title: '', text: '' }]); setOpen(parts.length) }}>
              <Icon name="plus" size={15} color={colors.text2} /><Text style={s.addText}>Add a part</Text>
            </Pressable>
          </View>
          {over > 0 && <Text style={s.error}>Too long by {over.toLocaleString()} characters.</Text>}
        </>
      )}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  head: { color: colors.text, fontSize: 18, fontWeight: '600', marginTop: 12, marginHorizontal: 4 },
  hint: { color: colors.text3, fontSize: 14, lineHeight: 19, marginHorizontal: 4, marginTop: -6 },
  card: { backgroundColor: colors.group, borderRadius: 24, overflow: 'hidden' },
  part: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.groupLine },
  partHead: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingHorizontal: 18, paddingVertical: 9 },
  title: { color: colors.text, fontSize: 16.5, fontWeight: '500' },
  sub: { color: colors.text3, fontSize: 13.5, marginTop: 2 },
  edit: { paddingHorizontal: 14, paddingBottom: 16, gap: 10 },
  field: { backgroundColor: colors.controlStrong, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11, color: colors.text, fontSize: 15.5 },
  text: { lineHeight: 21, paddingTop: 12, minHeight: 120, textAlignVertical: 'top' },
  remove: { color: colors.danger, fontSize: 15, paddingHorizontal: 4 },
  addText: { color: colors.text2, fontSize: 16 },
  failed: { alignItems: 'center', gap: 12 },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
  retry: { height: 34, paddingHorizontal: 18, borderRadius: 17, backgroundColor: colors.controlStrong, alignItems: 'center', justifyContent: 'center' },
  retryText: { color: colors.text, fontSize: 14.5, fontWeight: '600' },
}))
