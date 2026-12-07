import { appearanceOptions } from '@shared/lib/appearance'
import { useAppearancePreference } from '../lib/AppearanceProvider'
import { Chips } from '../components/Chips'
/**
 * Settings, laid out like Grok Bot's: a round glass X, then grouped cards. You, the apps your bots
 * can use, how much the main bot may do on its own, and the PC that runs them (pairing lives here).
 */
import { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeOut, LinearTransition, ReduceMotion } from 'react-native-reanimated'
import * as Clipboard from 'expo-clipboard'
import Constants from 'expo-constants'
import { router } from 'expo-router'
import type { Health } from '@shared/types'
import { useGroove } from '../lib/store'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { initials } from '../lib/initials'
import { Sheet } from '../components/SheetHeader'
import { Card, Label, Row } from '../components/Grouped'
import { font, useColors, themedStyles } from '../theme'
import { MODES, loadMode, pickMode, type Mode } from '../lib/permissions'
import { LocalModels } from '../components/LocalModels'
import { PhoneAlerts } from '../components/PhoneAlerts'
import { ProviderKey } from '../components/ProviderKey'
import { useUpdates, updatesOn, versionLine } from '../lib/updates'
import { BETA } from '@shared/lib/releases'

const CONN_LABEL: Record<string, string> = {
  open: 'Connected', connecting: 'Connecting…', closed: 'Reconnecting…', demo: 'Demo data',
  unpaired: 'Not paired', unauthorized: 'Pairing expired',
}

const UPDATE_LABEL: Record<string, string> = {
  off: 'Updates are off here', idle: 'Check for updates', checking: 'Checking…', current: 'Up to date · Check again',
  downloading: 'Downloading…', ready: 'Restarting…', error: 'Check failed · Try again', available: 'New update available',
}

const layout = LinearTransition.duration(220).reduceMotion(ReduceMotion.System)

export default function Settings() {
  const colors = useColors()
  const s = useStyles()
  const { choice, select } = useAppearancePreference()
  const conn = useGroove((s) => s.conn)
  const userName = useGroove((s) => s.userName)
  const main = useGroove((s) => s.bots.find((b) => b.featured) ?? s.bots.find((b) => b.profile === 'default'))
  const pair = useGroove((s) => s.pair)
  const forget = useGroove((s) => s.forget)
  const setUserName = useGroove((s) => s.setUserName)
  const [health, setHealth] = useState<Health | null>(null)
  const [mode, setMode] = useState<Mode | null>(null)
  const [pairing, setPairing] = useState(conn === 'demo' || conn === 'unpaired' || conn === 'unauthorized')
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const update = useUpdates()
  const [keeper, setKeeper] = useState<{ enabled: boolean } | null>(null)
  const [stealth, setStealth] = useState<{ on: boolean } | null>(null)
  const allBots = useGroove((s) => s.bots)
  const hiddenBots = allBots.filter((b) => b.hidden)
  const updateBot = useGroove((s) => s.updateBot)
  const profile = main?.profile ?? 'default'
  const live = conn === 'open' || conn === 'demo'

  useEffect(() => {
    if (!live) return
    let gone = false
    hub.rest<Health>('/api/health').then((h) => { if (!gone) setHealth(h) }).catch(() => {})
    loadMode(profile).then((m) => { if (!gone && m) setMode(m) }).catch(() => {})
    hub.rest<{ enabled: boolean }>('/api/memory').then((k) => { if (!gone) setKeeper(k) }).catch(() => {})
    hub.rest<{ on: boolean }>('/api/browser-stealth').then((v) => { if (!gone) setStealth(v) }).catch(() => {})
    return () => { gone = true }
  }, [live, profile])

  const submit = async (value = link) => {
    setBusy(true)
    setError('')
    try {
      await pair(value)
      haptic('success')
      router.back()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const paste = async () => {
    const text = (await Clipboard.getStringAsync()).trim()
    if (text) {
      setLink(text)
      void submit(text)
    }
  }

  const rename = () => {
    if (Platform.OS !== 'ios') return
    Alert.prompt('Your name', 'Bots use this when they talk to you.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: (v?: string) => { if (v?.trim()) void setUserName(v).then(() => haptic('success')) } },
    ], 'plain-text', userName, 'default')
  }

  const chooseMode = () => pickMode(profile, main?.name ?? 'your bot', mode, setMode)

  const current = MODES.find((m) => m.id === mode)
  const host = health?.hostname && conn !== 'demo' ? health.hostname : null

  return (
    <Sheet title="Settings" contentStyle={s.content}>

      <Label>Appearance</Label>
      <Chips items={appearanceOptions} value={choice} onChange={select} />
      <Label>Profile</Label>
      <Card>
        <Row
          left={<View style={s.me}><Text style={s.meText}>{initials(userName || 'Me')}</Text></View>}
          title={userName || 'You'}
          subtitle={conn === 'demo' ? 'Demo data on this phone' : host ? `Paired with ${host}` : CONN_LABEL[conn]}
          onPress={Platform.OS === 'ios' && live ? rename : undefined}
        />
      </Card>

      <Card>
        <Row title="About you" subtitle="What every bot knows about you." onPress={() => router.push('/owner-facts')} />
        <Row title="Your profile" subtitle="Paste a profile about you; every bot reads it." onPress={() => router.push('/owner-profile')} />
        <Row title="Time zone" subtitle="Your bots follow this phone's time zone." value={Intl.DateTimeFormat().resolvedOptions().timeZone} chevron={false} />
      </Card>

      <Label>Usage and costs</Label>
      <Card>
        <Row title="Usage and costs" subtitle="Which models your bots used and what they cost." onPress={() => router.push('/usage')} />
      </Card>

      <Label>Connectors and plugins</Label>
      <Card>
        <Row title="Connectors & Plugins" subtitle="Apps and tools your bots can use." onPress={() => router.push('/connect-apps')} />
      </Card>

      <Label>Privacy and security</Label>
      <Card>
        <Row title="Vault" subtitle="Logins, cards and contact info your bots can use." onPress={() => router.push('/vault')} />
        <Row title="Approvals" subtitle="When bots ask first, and what they may do without asking." onPress={() => router.push('/approval-rules')} />
      </Card>

      {conn === 'open' || conn === 'demo' ? <PhoneAlerts /> : null}

      <Label>Bots</Label>
      <Card>
        <Row title="Main bot permissions" subtitle={current ? current.detail : 'Loading…'} value={current?.label}
          onPress={live && mode ? chooseMode : undefined} />
        <Row title="Instructions for every bot" subtitle="Standing rules all your bots follow." onPress={() => router.push('/owner-rules')} />
        <Row title="Claude and Codex" subtitle="Let Claude Code or Codex send tasks to your bots." onPress={() => router.push('/agents')} />
        {stealth ? (
          <Row title="Make the bots’ browser harder for shops to detect" chevron={false}
            subtitle="Shops like noon, namshi and zara block the plain automated browser the bots use. This runs their Chrome in a quieter mode so those sites load. Take-over, screenshots and logins stay the same."
            right={<Switch value={stealth.on} onValueChange={(on) => {
              setStealth({ on })
              hub.rest('/api/browser-stealth', { on }).then(() => haptic('selection'), () => setStealth({ on: !on }))
            }} />} />
        ) : null}
      </Card>

      <Label>Memory</Label>
      <Card>
        <Row title="Memory" subtitle="The details your bots saved for later." onPress={() => router.push('/memory')} />
        {keeper ? (
          <Row title="Memory keeper" chevron={false}
            subtitle="Start a message with “Save to shared memory:” and a lasting detail to share with every bot. Only a cloud model saves it; small models never write."
            right={<Switch value={keeper.enabled} onValueChange={(on) => {
              setKeeper({ ...keeper, enabled: on })
              hub.rest('/api/memory', { enabled: on }).then(() => haptic('selection'), () => setKeeper({ ...keeper }))
            }} />} />
        ) : null}
      </Card>

      {hiddenBots.length > 0 && (
        <>
          <Label>Hidden bots</Label>
          <Card>
            {hiddenBots.map((b) => (
              <Row key={b.profile} title={b.name} subtitle={b.role || undefined} chevron={false}
                right={<Text style={s.updateNow}>Show</Text>}
                onPress={() => void updateBot(b.profile, { hidden: false }).then(() => haptic('success'), (e: Error) => Alert.alert('Not shown', e.message))} />
            ))}
          </Card>
        </>
      )}

      <Label>Models and API keys</Label>
      {conn === 'open' ? <ProviderKey /> : null}
      {live ? <LocalModels /> : null}

      <Label>This PC</Label>
      <Card>
        <Row title={host ?? 'Ghost Hub'} subtitle={health?.os && conn !== 'demo' ? health.os : undefined}
          value={CONN_LABEL[conn] ?? conn} valueColor={conn === 'open' ? colors.success : conn === 'demo' ? colors.text3 : colors.warn} />
        {conn !== 'demo' && hub.base ? <Row title="Address" value={hub.base.replace(/^https?:\/\//, '')} /> : null}
        {health?.hermes?.version && conn !== 'demo' ? <Row title="Hermes" value={health.hermes.version.replace(/^Hermes\s*/i, '')} /> : null}
        <Row title={conn === 'demo' ? 'Pair with your PC' : 'Pair again'} chevron={false}
          onPress={() => setPairing(!pairing)} right={<Text style={s.toggle}>{pairing ? 'Hide' : 'Show'}</Text>} />
      </Card>

      {pairing && (
        <Animated.View entering={FadeIn.duration(180).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.System)} layout={layout} style={s.pairBox}>
          <Text style={s.help}>On your PC, open Ghost Bot, then Settings, then Notifications, and copy the Tailscale pairing link (it starts with https://). Turn on Tailscale on this iPhone, then paste the link here. It works on 5G and away from home.</Text>
          <TextInput style={s.input} value={link} onChangeText={setLink} placeholder="https://your-pc.your-tailnet.ts.net:8443/#pair=…" placeholderTextColor={colors.text4}
            autoCapitalize="none" autoCorrect={false} keyboardType="url" keyboardAppearance={colors.scheme} onSubmitEditing={() => void submit()} returnKeyType="go" />
          <View style={s.actions}>
            <Pressable style={({ pressed }) => [s.button, pressed && s.pressed]} onPress={() => void paste()} disabled={busy}>
              <Text style={s.buttonText}>Paste link</Text>
            </Pressable>
            <Pressable style={({ pressed }) => [s.button, s.primary, (!link.trim() || busy) && s.disabled, pressed && s.pressed]} onPress={() => void submit()} disabled={!link.trim() || busy}>
              {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={[s.buttonText, { color: colors.onPrimary }]}>Pair</Text>}
            </Pressable>
          </View>
          {!!error && <Text style={s.error}>{error}</Text>}
        </Animated.View>
      )}

      <Label>About Ghost Bot</Label>
      <Card>
        <Row title="Version" value={`${versionLine(Constants.expoConfig?.version ?? '')}${BETA ? ' · Beta' : ''}`} chevron={false} />
        <Row title="Version history" subtitle="What each version brought" onPress={() => router.push('/versions')} />
        {update.state === 'available' ? (
          <Row title="New update available" subtitle={update.notes[0] ?? 'Tap to download it from your PC and restart.'}
            right={<Text style={s.updateNow}>Update</Text>} chevron={false} onPress={() => void update.install()} />
        ) : (
          <Row title={UPDATE_LABEL[update.state]}
            subtitle={update.state === 'error' ? 'Your PC could not be reached. Check Tailscale is on.' : update.state === 'off' ? 'Updates arrive in the installed app, not in this preview.' : 'Your PC sends new versions here. Nothing installs until you tap Update.'}
            right={update.state === 'checking' || update.state === 'downloading' ? <ActivityIndicator color={colors.text3} /> : undefined}
            chevron={false} onPress={updatesOn && update.state !== 'checking' && update.state !== 'downloading' ? () => void update.check() : undefined} />
        )}
      </Card>

      {conn !== 'demo' && (
        <Animated.View layout={layout}>
          <Card>
            <Row title="Forget this PC" danger chevron={false} onPress={() => {
              const go = () => { haptic('selection'); void forget() }
              if (Platform.OS === 'ios') Alert.alert('Forget this PC?', 'The phone shows demo data until you pair again.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Forget', style: 'destructive', onPress: go }])
              else go()
            }} />
          </Card>
        </Animated.View>
      )}

      <Animated.Text layout={layout} style={s.version}>Ghost Bot {Constants.expoConfig?.version ?? ''}{BETA ? ' Beta' : ''}</Animated.Text>
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 48, gap: 14 },
  me: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.controlStrong, alignItems: 'center', justifyContent: 'center' },
  meText: { color: colors.text, fontFamily: font.semibold, fontSize: 16.5, fontWeight: '600' },
  toggle: { color: colors.text3, fontFamily: font.text, fontSize: 16.5 },
  updateNow: { color: '#0a84ff', fontFamily: font.semibold, fontSize: 16.5, fontWeight: '600' },
  pairBox: { backgroundColor: colors.group, borderRadius: 22, paddingTop: 4 },
  help: { color: colors.text2, fontFamily: font.text, fontSize: 15, lineHeight: 20, padding: 16, paddingBottom: 10 },
  input: { marginHorizontal: 16, paddingHorizontal: 14, height: 46, borderRadius: 14, backgroundColor: colors.surface, color: colors.text, fontFamily: font.text, fontSize: 16.5 },
  actions: { flexDirection: 'row', gap: 10, padding: 16 },
  button: { flex: 1, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.controlStrong },
  primary: { backgroundColor: colors.text },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
  buttonText: { color: colors.text, fontFamily: font.semibold, fontSize: 17, fontWeight: '600' },
  error: { color: colors.danger, fontFamily: font.text, fontSize: 15, paddingHorizontal: 16, paddingBottom: 16 },
  version: { color: colors.text4, fontFamily: font.text, fontSize: 13, textAlign: 'center', marginTop: 12 },
}))
