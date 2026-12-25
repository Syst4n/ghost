/** Make a bot: live preview, a name, a shape and a color. Opens as a sheet from the + button.
 *  The PC creates a real Hermes profile with its own job file, memory, skills and chat. */
import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, TextInput, View } from 'react-native'
import Animated, { ReduceMotion, useAnimatedStyle, withSpring } from 'react-native-reanimated'
import { router } from 'expo-router'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { Avatar } from '../components/Avatar'
import { PressScale } from '../components/Motion'
import { AvatarPicker } from '../components/AvatarPicker'
import { Sheet } from '../components/SheetHeader'
import { Card, Label, Row } from '../components/Grouped'
import { Icon } from '../components/Icon'
import { useColors, themedStyles } from '../theme'
import { AUTOMATIC, modelHint, newBotChoices, SAME_AS_STANLY, startModel } from '@shared/lib/vision'

function Preview({ color, shape }: { color: string; shape: string }) {
  const s = useStyles()
  // The preview bounces a little each time the shape or color changes.
  const style = useAnimatedStyle(() => ({ transform: [{ scale: withSpring(1, { damping: 9, stiffness: 260, reduceMotion: ReduceMotion.System }) }] }), [color, shape])
  return (
    <Animated.View key={`${shape}${color}`} style={[s.preview, style]}>
      <Avatar bot={{ color, shape, avatar: null }} size={150} />
    </Animated.View>
  )
}

/** The models the bots use come first, so these are usually enough; one tap shows the rest. */
const FIRST_MODELS = 6

export default function NewBot() {
  const colors = useColors()
  const s = useStyles()
  const createBot = useGroove((st) => st.createBot)
  const [name, setName] = useState('')
  const [shape, setShape] = useState('block')
  const [color, setColor] = useState('#1884FC')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const providers = useGroove((st) => st.models)
  const bots = useGroove((st) => st.bots)
  const [model, setModel] = useState(AUTOMATIC)
  const [showAll, setShowAll] = useState(false)
  const choices = useMemo(() => newBotChoices(providers, bots), [providers, bots])
  const shown = showAll ? choices : choices.slice(0, FIRST_MODELS)
  useEffect(() => { useGroove.getState().loadModels().catch(() => {}) }, [])
  const ready = name.trim().length > 0 && !busy

  const create = async () => {
    if (!ready) return
    setBusy(true)
    setError('')
    try {
      const profile = await createBot({ name: name.trim(), color, shape, ...startModel(model) })
      haptic('success')
      router.back()
      useGroove.getState().openChat(profile)
      setTimeout(() => router.push({ pathname: '/chat/[profile]', params: { profile } }), 350)
    } catch (e) {
      setError((e as Error).message || 'Could not create the bot. Check that the PC is on.')
      setBusy(false)
    }
  }

  return (
    <Sheet title="Create New Bot" contentStyle={s.content} footer={
      <View style={s.footer}>
        {!!error && <Text style={s.error}>{error}</Text>}
        <PressScale onPress={() => void create()} disabled={!ready} style={[s.create, ready && s.createOn]} accessibilityRole="button" accessibilityState={{ disabled: !ready }}>
          {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={[s.createText, ready && { color: colors.onPrimary }]}>Create</Text>}
        </PressScale>
      </View>}>
      <Preview color={color} shape={shape} />
      <TextInput style={s.name} value={name} onChangeText={setName} placeholder="Name your Bot" placeholderTextColor={colors.text4}
        keyboardAppearance={colors.scheme} returnKeyType="done" maxLength={40} textAlign="center" />
      <AvatarPicker shape={shape} color={color} onShape={setShape} onColor={setColor} />
      <View style={s.models}>
        <Label>Model</Label>
        <Card>
          {[{ key: AUTOMATIC, title: 'Automatic', subtitle: 'Recommended' },
            { key: SAME_AS_STANLY, title: 'Same as the main bot', subtitle: 'May not read photos' },
            ...shown.map((c) => ({ key: `${c.provider}|${c.model}`, title: c.model, subtitle: `${c.group}${c.vision ? ' · sees photos' : ' · no photos'}` }))]
            .map((o) => (
              <Row key={o.key} title={o.title} subtitle={o.subtitle} chevron={false} onPress={() => setModel(o.key)}
                right={model === o.key ? <Icon name="checkmark" size={15} color={colors.text} /> : null} />
            ))}
          {!showAll && choices.length > shown.length && <Row title={`Show all ${choices.length} models`} onPress={() => setShowAll(true)} />}
        </Card>
        <Text style={s.hint}>{modelHint(model, choices) || 'You can change it later on the bot\'s page.'}</Text>
      </View>
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.surface },
  content: { paddingHorizontal: 20, paddingBottom: 120, gap: 24, alignItems: 'center' },
  preview: { marginTop: 20, marginBottom: 8, width: 170, height: 170, alignItems: 'center', justifyContent: 'center' },
  name: { alignSelf: 'stretch', height: 58, borderRadius: 18, backgroundColor: colors.control, color: colors.text, fontSize: 22, fontWeight: '500', paddingHorizontal: 16 },
  // The Model title, the list and the hint each get their own room (they ran together, Owner, 8 Dec 2026).
  models: { alignSelf: 'stretch', gap: 8, marginTop: 8 },
  hint: { color: colors.text4, fontSize: 13.5, lineHeight: 19, marginTop: 4, textAlign: 'center', paddingHorizontal: 12 },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center', marginBottom: 10 },
  footer: { paddingHorizontal: 24, paddingBottom: 34, paddingTop: 8 },
  create: { height: 54, borderRadius: 27, backgroundColor: colors.controlStrong, alignItems: 'center', justifyContent: 'center' },
  createOn: { backgroundColor: colors.text },
  createText: { color: colors.text4, fontSize: 18, fontWeight: '600' },
}))
