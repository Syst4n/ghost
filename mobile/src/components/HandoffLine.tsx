/**
 * "Sauron → Chef · Sauron passed this to Chef · Luna · kitchen question" under your first message in a routed thread
 * (KHA-124, approved preview "2b-thread-iphone"). A tap opens the choices: Stronger model (Terra), Change bot…, and
 * Why Chef?. Only threads the router handed over have one.
 */
import { ActionSheetIOS, Alert, Platform, StyleSheet, Text, View } from 'react-native'
import type { Bot } from '@shared/types'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { threadIdOf, useThreads } from '../lib/threads'
import { firstName, modelLabel, sendFeedback, startRouted } from '../lib/router'
import { Avatar } from './Avatar'
import { Glass } from './Glass'
import { Icon } from './Icon'
import { PressScale } from './Motion'
import { Sauron } from './Sauron'
import { themedStyles, useColors } from '../theme'

export function HandoffLine({ chatKey, bot, request, onMoved }: {
  chatKey: string; bot: Bot; request: string; onMoved?: (key: string) => void
}) {
  const s = useStyles()
  const colors = useColors()
  const id = threadIdOf(chatKey)
  const route = useThreads((st) => (id ? st.byProfile[bot.profile]?.find((t) => t.id === id)?.route : undefined))
  const bots = useGroove((st) => st.bots)
  if (!route?.by || !id) return null
  const by = route.by
  const first = firstName(bot.name)
  const strong = bot.models?.mode === 'auto' ? bot.models.deep?.model : undefined
  const canStep = !!strong && route.tier !== 'deep' && strong !== route.model
  const why = `${by} gave this to ${first}${route.reason ? `: ${route.reason}` : ''}.${route.model ? ` It runs on ${modelLabel(route.model)}${route.tier === 'deep' ? ', the stronger model' : ''}.` : ''}`

  const stronger = () => {
    sendFeedback('stronger', bot.profile)
    haptic('success')
    void useThreads.getState().update(bot.profile, id, { route: { ...route, tier: 'deep', model: strong, reason: 'you asked for stronger' } }).catch(() => {})
    useGroove.getState().send(chatKey, 'Take another, more careful pass at this.', [], { tier: 'deep' })
  }
  const others = bots.filter((b) => !b.hidden && b.profile !== bot.profile)
  const moveTo = (to: Bot) => {
    sendFeedback('change', bot.profile, to.profile)
    haptic('success')
    startRouted({ profile: to.profile, task: request, reason: 'you moved it', by })
      .then((key) => onMoved?.(key))
      .catch((e: Error) => Alert.alert('Not moved', e.message))
  }
  const changeBot = () => {
    if (Platform.OS !== 'ios') return
    const options = [...others.map((b) => b.name), 'Cancel']
    ActionSheetIOS.showActionSheetWithOptions({ title: `Give “${request.slice(0, 60)}” to`, options, cancelButtonIndex: options.length - 1 },
      (i) => { const to = others[i]; if (to) moveTo(to) })
  }
  const open = () => {
    haptic('selection')
    if (Platform.OS !== 'ios') { changeBot(); return }
    const acts = [
      ...(canStep ? [{ label: `Stronger model (${modelLabel(strong)})`, run: stronger }] : []),
      { label: 'Change bot…', run: changeBot },
      { label: `Why ${first}?`, run: () => Alert.alert(`Why ${first}?`, why) },
    ]
    ActionSheetIOS.showActionSheetWithOptions({ title: 'Hand-off', options: [...acts.map((a) => a.label), 'Cancel'], cancelButtonIndex: acts.length },
      (i) => acts[i]?.run())
  }
  return (
    <View style={s.wrap}>
      <PressScale onPress={open} accessibilityRole="button"
        accessibilityLabel={`${by} passed this to ${first}${route.model ? `, ${modelLabel(route.model)}` : ''}. Stronger model, change bot or why`}>
        <Glass interactive style={s.line}>
        <View style={s.who}>
          <Sauron size={16} glance label={by} />
          <Icon name="arrow.right" size={11} color={colors.text4} />
          <Avatar bot={bot} size={20} />
        </View>
        <Text style={s.text} numberOfLines={1}>
          <Text style={s.by}>{by}</Text> passed this to <Text style={s.to}>{first}</Text>
          {route.model ? ` · ${modelLabel(route.model)}` : ''}{route.reason ? ` · ${route.reason}` : ''}
        </Text>
        </Glass>
      </PressScale>
    </View>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  wrap: { alignItems: 'center', paddingVertical: 8, paddingHorizontal: 14 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 9, maxWidth: '100%', paddingLeft: 10, paddingRight: 14, height: 40, borderRadius: 20 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 36, overflow: 'visible' },
  text: { color: colors.text2, fontSize: 13.5, flexShrink: 1 },
  by: { color: '#ff8a3d', fontWeight: '600' },
  to: { color: colors.text, fontWeight: '600' },
}))
