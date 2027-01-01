/**
 * A bot's profile, laid out like Grok Bot's: big avatar, name and an Edit pill, then grouped cards.
 * What it has made and been sent (Library), what it is doing on the PC, its routines, how much it
 * may do before asking, and whether it notifies you.
 */
import { useCallback, useEffect, useState } from 'react'
import { LinearGradient } from 'expo-linear-gradient'
import { Alert, Platform, ScrollView, StyleSheet, Switch, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import Animated from 'react-native-reanimated'
import { softIn } from '../../lib/soft'
import type { LibraryItem, Routine } from '@shared/types'
import { useGroove } from '../../lib/store'
import { hub } from '../../lib/hub'
import { haptic } from '../../lib/haptics'
import { permissionSummary, permissionsFrom } from '@shared/lib/permissions'
import { Avatar } from '../../components/Avatar'
import { Card, Label, Row } from '../../components/Grouped'
import { GlassButton } from '../../components/GlassButton'
import { GlassMenu } from '../../components/GlassMenu'
import { PressScale } from '../../components/Motion'
import { size, useColors, themedStyles } from '../../theme'

const STATUS: Record<string, string> = { idle: 'Idle', sending: 'Working', thinking: 'Working', streaming: 'Replying', stopping: 'Stopping', opening: 'Opening' }

export default function BotProfile() {
  const colors = useColors()
  const s = useStyles()
  const { profile } = useLocalSearchParams<{ profile: string }>()
  const insets = useSafeAreaInsets()
  const bot = useGroove((s) => s.bots.find((b) => b.profile === profile))
  const status = useGroove((s) => s.chats[profile]?.status ?? 'idle')
  const [files, setFiles] = useState<number | null>(null)
  const [routines, setRoutines] = useState<Routine[] | null>(null)
  const [may, setMay] = useState('')
  const [muted, setMuted] = useState<Record<string, boolean> | null>(null)
  // Phone alerts switched off in Settings: this bot's switch can't do anything yet, so it says so (KHA-62).
  const [alertsOff, setAlertsOff] = useState(false)

  // Reload when coming back from Library or Routines, so the counts stay right.
  useFocusEffect(useCallback(() => {
    let gone = false
    const q = encodeURIComponent(profile)
    hub.rest<{ items?: LibraryItem[] }>(`/api/library?profile=${q}`).then((d) => { if (!gone) setFiles(d.items?.length ?? 0) }).catch(() => {})
    hub.rest<{ routines?: Routine[] }>(`/api/routines?profile=${q}`).then((d) => { if (!gone) setRoutines(d.routines ?? []) }).catch(() => {})
    hub.rest(`/api/abilities?profile=${encodeURIComponent(profile)}`).then((raw) => { const p = permissionsFrom(raw); if (!gone && p) setMay(permissionSummary(p).text) }).catch(() => {})
    hub.rest<{ muted?: Record<string, boolean>; ntfy?: { enabled?: boolean } }>('/api/notify').then((d) => {
      if (!gone) { setMuted(d.muted ?? {}); setAlertsOff(!d.ntfy?.enabled) }
    }).catch(() => {})
    return () => { gone = true }
  }, [profile]))
  useEffect(() => { if (!bot) router.back() }, [bot])

  if (!bot) return <View style={s.screen} />
  const on = routines?.filter((r) => r.enabled).length ?? 0
  const policy = bot.models?.mode && bot.models.mode !== 'single' ? bot.models.mode : ''
  const modelName = policy ? `${policy[0]!.toUpperCase()}${policy.slice(1)} \u00b7 ${bot.models?.fast?.model ?? ''}` : (bot.model?.model || 'Choose')
  const notifyOn = muted ? !muted[profile] : true
  const setNotify = (v: boolean) => {
    const next = { ...(muted ?? {}), [profile]: !v }
    setMuted(next)
    hub.rest('/api/notify/prefs', { muted: next }).catch((e: Error) => { setMuted(muted); Alert.alert('Not saved', e.message) })
  }
  const newChat = () => {
    const go = () => useGroove.getState().newChat(profile).then(() => haptic('success')).catch((e: Error) => Alert.alert('Not now', e.message))
    if (Platform.OS !== 'ios') return void go()
    Alert.alert('Start a new chat?', `${bot.name} keeps this conversation on your PC and starts fresh.`, [
      { text: 'Cancel', style: 'cancel' }, { text: 'Start New Chat', onPress: () => void go() },
    ])
  }

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={[s.content, { paddingTop: insets.top + 6 + size.button + 20, paddingBottom: insets.bottom + 40 }]}>
        <Animated.View entering={softIn} style={s.top}>
          <Avatar bot={bot} size={110} />
          <Text style={s.name}>{bot.name}</Text>
          {!!(bot.description || bot.role) && <Text style={s.role} numberOfLines={3}>{bot.description || bot.role}</Text>}
          <PressScale onPress={() => router.push({ pathname: '/edit-bot', params: { profile } })} style={s.edit} accessibilityRole="button" accessibilityLabel="Edit bot">
            <Text style={s.editText}>Edit</Text>
          </PressScale>
        </Animated.View>

        <Card icons>
          <Row icon="folder" iconColor="#5ac8fa" title="Library" value={files ? String(files) : undefined}
            onPress={() => router.push({ pathname: '/library', params: { profile } })} />
          <Row icon="desktopcomputer" iconColor="#4f8dff" title="Computer" value={STATUS[status] ?? 'Idle'}
            valueColor={status === 'idle' ? undefined : colors.success} />
        </Card>

        <Label>Configure bot</Label>
        <Card icons>
          <Row icon="cpu" iconColor="#a873ff" title="Model" value={modelName}
            onPress={() => router.push({ pathname: '/bot-model', params: { profile } })} />
          <Row icon="clock" iconColor="#ff9f2e" title="Routines" value={routines ? (routines.length ? `${on} on` : 'None') : undefined}
            onPress={() => router.push({ pathname: '/routines', params: { profile } })} />
          <Row icon="hand.raised" iconColor="#f2c94c" title="Permissions" value={may || undefined}
            onPress={() => router.push({ pathname: '/settings/permissions', params: { profile } })} />
          <Row icon="puzzlepiece.extension" iconColor="#22c3b6" title="Connect apps" onPress={() => router.push('/connect-apps')} />
        </Card>

        <Card icons>
          <Row icon="bell" iconColor="#ff5e57" title="Notifications" chevron={false}
            subtitle={alertsOff ? 'Phone alerts are off in Settings' : undefined} right={<Switch value={notifyOn} disabled={!muted} onValueChange={(v) => { haptic('selection'); setNotify(v) }} />} />
        </Card>
        <Text style={s.foot}>Get notified when this bot finishes or is waiting for you.</Text>
      </ScrollView>

      {/* The page fades out under the status bar and the buttons instead of sliding under them sharp (KHA-62). */}
      <LinearGradient colors={[colors.sheet, colors.sheet + 'e6', colors.sheet + '00']} locations={[0, 0.55, 1]}
        style={[s.fade, { height: insets.top + size.button + 30 }]} pointerEvents="none" />
      <View style={[s.head, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
        <GlassButton icon="chevron.left" label="Back" onPress={() => router.back()} />
        <GlassMenu icon="ellipsis" label="Bot actions" items={[
          { id: 'chat', label: 'Open Chat', icon: 'bubble.left', onPress: () => router.back() },
          { id: 'new', label: 'Start a New Chat', icon: 'square.and.pencil', disabled: status !== 'idle', onPress: newChat },
        ]} />
      </View>
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  fade: { position: 'absolute', left: 0, right: 0, top: 0 },
  screen: { flex: 1, backgroundColor: colors.sheet },
  content: { paddingHorizontal: 18, gap: 16 },
  top: { alignItems: 'center', gap: 8, marginBottom: 14 },
  name: { color: colors.text, fontSize: 27, fontWeight: '700', marginTop: 8 },
  role: { color: colors.text3, fontSize: 15, textAlign: 'center', paddingHorizontal: 30, lineHeight: 20 },
  edit: { marginTop: 6, height: 38, paddingHorizontal: 22, borderRadius: 19, backgroundColor: colors.control, justifyContent: 'center' },
  editText: { color: colors.text, fontSize: 16, fontWeight: '500' },
  foot: { color: colors.text4, fontSize: 13.5, lineHeight: 19, marginLeft: 18, marginTop: -8 },
  head: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: size.edge },
}))
