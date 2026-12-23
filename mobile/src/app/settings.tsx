/**
 * Settings, laid out like ChatGPT's iPhone Settings (Owner, 8 Dec 2026): black, a card for you, then one list of
 * pages with coloured icons. Each page (General, Notifications, Privacy...) slides in over the list inside the same
 * sheet, with a back button and a swipe right to come back, and uses the same black page with grouped cards.
 * What is inside each page is what Settings already had, moved, not changed.
 */
import { appearanceOptions } from '@shared/lib/appearance'
import { useAppearancePreference } from '../lib/AppearanceProvider'
import { Chips } from '../components/Chips'
import { useEffect, useState, type ReactNode } from 'react'
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions } from 'react-native'
import Animated, { Easing, FadeIn, FadeOut, LinearTransition, ReduceMotion, interpolate, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import type { SFSymbol } from 'expo-symbols'
import * as Clipboard from 'expo-clipboard'
import Constants from 'expo-constants'
import { router } from 'expo-router'
import type { Health } from '@shared/types'
import { useGroove } from '../lib/store'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { initials } from '../lib/initials'
import { Sheet } from '../components/SheetHeader'
import { GlassButton } from '../components/GlassButton'
import { Card, Label, Row } from '../components/Grouped'
import { PressScale } from '../components/Motion'
import { font, useColors, themedStyles } from '../theme'
import { MODES, loadMode, pickMode, type Mode } from '../lib/permissions'
import { LocalModels } from '../components/LocalModels'
import { PhoneAlerts } from '../components/PhoneAlerts'
import { Subscriptions } from '../components/Subscriptions'
import { useUpdates, updatesOn, versionLine } from '../lib/updates'
import { PcUpdate } from '../components/PcUpdate'
import { BETA } from '@shared/lib/releases'
import { HomeBotSetting } from '../components/HomeBotSetting'
import ConnectApps from './connect-apps'

const CONN_LABEL: Record<string, string> = {
  open: 'Connected', connecting: 'Connecting…', closed: 'Reconnecting…', demo: 'Demo data',
  unpaired: 'Not paired', unauthorized: 'Pairing expired',
}

const UPDATE_LABEL: Record<string, string> = {
  off: 'Updates are off here', idle: 'Check for updates', checking: 'Checking…', current: 'Up to date · Check again',
  downloading: 'Downloading…', ready: 'Restarting…', error: 'Check failed · Try again', available: 'New update available',
}

const layout = LinearTransition.duration(220).reduceMotion(ReduceMotion.System)
const slide = { duration: 300, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System }

type Page = 'account' | 'bots' | 'general' | 'notifications' | 'connectors' | 'privacy' | 'models' | 'pc' | 'about'
const TITLES: Record<Page, string> = {
  account: 'Your Account', bots: 'Customize Bots', general: 'General', notifications: 'Notifications',
  connectors: 'Connectors & Plugins', privacy: 'Privacy and Security', models: 'Models and API Keys', pc: 'This PC', about: 'About Ghost Bot',
}

/** The icons' colours, one per row, like iOS's own Settings (Owner's ChatGPT "Customize" screenshot). */
const TINT = {
  gear: '#9a9aa0', usage: '#34c77b', bell: '#ff5e57', plug: '#22c3b6', lock: '#4f8dff', cpu: '#a873ff',
  pc: '#5ac8fa', info: '#9a9aa0', rules: '#ff9f2e', memory: '#ffb340', agents: '#d97757', perms: '#f2c94c',
  vault: '#b38cff', approvals: '#4f8dff', person: '#5ac8fa', clock: '#9a9aa0', hidden: '#9a9aa0',
  theme: '#8e8ef0', history: '#9a9aa0', update: '#34c77b', link: '#4f8dff',
}

export default function Settings() {
  const colors = useColors()
  const s = useStyles()
  const { width } = useWindowDimensions()
  const conn = useGroove((s) => s.conn)
  const userName = useGroove((s) => s.userName)
  const main = useGroove((s) => s.bots.find((b) => b.featured) ?? s.bots.find((b) => b.profile === 'default'))
  const [health, setHealth] = useState<Health | null>(null)
  const [mode, setMode] = useState<Mode | null>(null)
  const [stealth, setStealth] = useState<{ on: boolean } | null>(null)
  const profile = main?.profile ?? 'default'
  const live = conn === 'open' || conn === 'demo'
  const unpaired = conn === 'demo' || conn === 'unpaired' || conn === 'unauthorized'

  useEffect(() => {
    if (!live) return
    let gone = false
    hub.rest<Health>('/api/health').then((h) => { if (!gone) setHealth(h) }).catch(() => {})
    loadMode(profile).then((m) => { if (!gone && m) setMode(m) }).catch(() => {})
    hub.rest<{ on: boolean }>('/api/browser-stealth').then((v) => { if (!gone) setStealth(v) }).catch(() => {})
    return () => { gone = true }
  }, [live, profile])

  // The open page slides over the list; `shown` stays set while it slides back out.
  const [page, setPage] = useState<Page | null>(null)
  const [shown, setShown] = useState<Page | null>(null)
  const x = useSharedValue(0)
  const openPage = (p: Page) => { setShown(p); setPage(p); x.value = withTiming(1, slide) }
  const gone = () => setShown(null)
  const closePage = () => { setPage(null); x.value = withTiming(0, slide, (done) => { if (done) scheduleOnRN(gone) }) }
  // Swipe right anywhere on a page to go back to the list, as with iOS's own back swipe.
  const back = usePanGesture({
    activeOffsetX: 16,
    failOffsetY: [-12, 12],
    // Connectors has a row of chips that scrolls sideways, so there only the left edge swipes back.
    hitSlop: shown === 'connectors' ? { left: 0, width: 32 } : undefined,
    onUpdate: (e) => { 'worklet'; x.value = Math.max(0, Math.min(1, 1 - e.translationX / width)) },
    onDeactivate: (e) => {
      'worklet'
      const close = x.value < 0.65 || e.velocityX > 500
      x.value = withTiming(close ? 0 : 1, slide, (done) => { if (done && close) scheduleOnRN(gone) })
      if (close) scheduleOnRN(setPage, null)
    },
  })
  const listStyle = useAnimatedStyle(() => ({ transform: [{ translateX: interpolate(x.value, [0, 1], [0, -width * 0.28]) }] }))
  const pageStyle = useAnimatedStyle(() => ({ transform: [{ translateX: interpolate(x.value, [0, 1], [width, 0]) }] }))

  const host = health?.hostname && conn !== 'demo' ? health.hostname : null
  const current = MODES.find((m) => m.id === mode)
  const chooseMode = () => pickMode(profile, main?.name ?? 'your bot', mode, setMode)

  return (
    <View style={s.root}>
      <Animated.View style={[StyleSheet.absoluteFill, listStyle]} pointerEvents={page ? 'none' : 'auto'}>
        <Sheet title="Settings" contentStyle={s.content}>
          {unpaired && (
            <View style={s.promo}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={s.promoTitle}>{conn === 'unauthorized' ? 'Pair again with your PC' : 'Pair with your PC'}</Text>
                <Text style={s.promoText}>{conn === 'unauthorized' ? 'This phone is no longer paired.' : 'See your own bots instead of demo data.'}</Text>
              </View>
              <PressScale onPress={() => openPage('pc')} style={s.promoButton} accessibilityRole="button" accessibilityLabel="Pair">
                <Text style={s.promoButtonText}>Pair</Text>
              </PressScale>
            </View>
          )}

          <Card>
            <Row left={<View style={s.me}><Text style={s.meText}>{initials(userName || 'Me')}</Text></View>}
              title={userName || 'You'} value={conn === 'demo' ? 'Demo' : host ?? CONN_LABEL[conn]} onPress={() => openPage('account')} />
          </Card>

          <Card>
            <Row icon="slider.horizontal.3" iconColor={TINT.rules} title="Customize Bots" subtitle="Rules, memory, Claude and Codex, hidden bots"
              onPress={() => openPage('bots')} />
          </Card>

          <Card icons>
            <Row icon="gearshape" iconColor={TINT.gear} title="General" onPress={() => openPage('general')} />
            <Row icon="arrow.triangle.branch" iconColor="#ff8a3d" title="Routing" onPress={() => router.push('/routing')} />
            <Row icon="chart.bar.xaxis" iconColor={TINT.usage} title="Usage and Costs" onPress={() => router.push('/usage')} />
            <Row icon="bell" iconColor={TINT.bell} title="Notifications" onPress={() => openPage('notifications')} />
            <Row icon="puzzlepiece.extension" iconColor={TINT.plug} title="Connectors and Plugins" onPress={() => openPage('connectors')} />
            <Row icon="lock.shield" iconColor={TINT.lock} title="Privacy and Security" onPress={() => openPage('privacy')} />
            <Row icon="cpu" iconColor={TINT.cpu} title="Models and API Keys" onPress={() => openPage('models')} />
            <Row icon="desktopcomputer" iconColor={TINT.pc} title="This PC" value={CONN_LABEL[conn]}
              valueColor={conn === 'open' ? colors.success : conn === 'demo' ? colors.text3 : colors.warn} onPress={() => openPage('pc')} />
            <Row icon="info.circle" iconColor={TINT.info} title="About Ghost Bot" onPress={() => openPage('about')} />
          </Card>

          {conn !== 'demo' && <Forget />}
          <Animated.Text layout={layout} style={s.version}>Ghost Bot {Constants.expoConfig?.version ?? ''}{BETA ? ' Beta' : ''}</Animated.Text>
        </Sheet>
      </Animated.View>

      {shown && (
        <GestureDetector gesture={back}>
          <Animated.View style={[StyleSheet.absoluteFill, s.page, pageStyle]}>
            {/* A page of this sheet, not a second sheet on top of it: iOS can refuse a sheet shown over a sheet
                that is still moving, and react-native-screens then shows no more sheets until the app is restarted. */}
            {shown === 'connectors' ? <ConnectApps left={<GlassButton icon="chevron.left" label="Back" onPress={closePage} />} /> : (
            <Sheet title={TITLES[shown]} contentStyle={s.content}
              left={<GlassButton icon="chevron.left" label="Back" onPress={closePage} />}>
              {shown === 'account' && <AccountPage host={host} />}
              {shown === 'bots' && <BotsPage modeLabel={current?.label} modeDetail={current ? current.detail : 'Loading…'} onMode={live && mode ? chooseMode : undefined} />}
              {shown === 'general' && <GeneralPage />}
              {shown === 'notifications' && (live ? <PhoneAlerts /> : <Text style={s.note}>Pair with your PC to set up alerts.</Text>)}
              {shown === 'privacy' && <PrivacyPage stealth={stealth} setStealth={setStealth} />}
              {shown === 'models' && <>
                {live ? <Subscriptions /> : null}
                {live ? <LocalModels /> : null}
                {!live && <Text style={s.note}>Pair with your PC to see its models.</Text>}
              </>}
              {shown === 'pc' && <PcPage health={health} host={host} onPaired={closePage} />}
              {shown === 'about' && <AboutPage />}
            </Sheet>
            )}
          </Animated.View>
        </GestureDetector>
      )}
    </View>
  )
}

function AccountPage({ host }: { host: string | null }) {
  const s = useStyles()
  const conn = useGroove((s) => s.conn)
  const userName = useGroove((s) => s.userName)
  const setUserName = useGroove((s) => s.setUserName)
  const live = conn === 'open' || conn === 'demo'
  const rename = () => {
    if (Platform.OS !== 'ios') return
    Alert.prompt('Your name', 'Bots use this when they talk to you.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: (v?: string) => { if (v?.trim()) void setUserName(v).then(() => haptic('success')) } },
    ], 'plain-text', userName, 'default')
  }
  return (
    <>
      <View style={s.hero}>
        <View style={s.heroFace}><Text style={s.heroText}>{initials(userName || 'Me')}</Text></View>
        <Text style={s.heroName}>{userName || 'You'}</Text>
        <Text style={s.heroSub}>{conn === 'demo' ? 'Demo data on this phone' : host ? `Paired with ${host}` : CONN_LABEL[conn]}</Text>
      </View>
      <Card icons>
        <Row icon="pencil" iconColor={TINT.person} title="Your name" value={userName || undefined} onPress={Platform.OS === 'ios' && live ? rename : undefined} />
        <Row icon="person.text.rectangle" iconColor={TINT.person} title="About you" subtitle="What every bot knows about you." onPress={() => router.push('/owner-facts')} />
        <Row icon="clock" iconColor={TINT.clock} title="Time zone" subtitle="Your bots follow this phone's time zone." value={Intl.DateTimeFormat().resolvedOptions().timeZone} chevron={false} />
      </Card>
    </>
  )
}

function BotsPage({ modeLabel, modeDetail, onMode }: { modeLabel?: string; modeDetail: string; onMode?: () => void }) {
  const s = useStyles()
  const allBots = useGroove((s) => s.bots)
  const updateBot = useGroove((s) => s.updateBot)
  const hiddenBots = allBots.filter((b) => b.hidden)
  return (
    <>
      <Card icons>
        <Row icon="list.bullet.rectangle" iconColor={TINT.rules} title="Instructions for every bot" subtitle="Standing rules all your bots follow." onPress={() => router.push('/owner-rules')} />
        <Row icon="book" iconColor={TINT.memory} title="Memory" subtitle="The details your bots saved for later." onPress={() => router.push('/memory')} />
        <Row icon="hand.raised" iconColor={TINT.perms} title="Main bot permissions" subtitle={modeDetail} value={modeLabel} onPress={onMode} />
        <Row icon="terminal" iconColor={TINT.agents} title="Claude and Codex" subtitle="Let Claude Code or Codex send tasks to your bots." onPress={() => router.push('/agents')} />
      </Card>
      {hiddenBots.length > 0 && (
        <>
          <Label>Hidden bots</Label>
          <Card>
            {hiddenBots.map((b) => (
              <Row key={b.profile} title={b.name} subtitle={b.role || undefined} chevron={false}
                right={<Text style={s.link}>Show</Text>}
                onPress={() => void updateBot(b.profile, { hidden: false }).then(() => haptic('success'), (e: Error) => Alert.alert('Not shown', e.message))} />
            ))}
          </Card>
        </>
      )}
    </>
  )
}

function GeneralPage() {
  const { choice, select } = useAppearancePreference()
  return (
    <>
      <Label>Appearance</Label>
      <Chips items={appearanceOptions} value={choice} onChange={select} />
      <HomeBotSetting />
    </>
  )
}

function PrivacyPage({ stealth, setStealth }: { stealth: { on: boolean } | null; setStealth: (v: { on: boolean }) => void }) {
  return (
    <>
      <Card icons>
        <Row icon="key" iconColor={TINT.vault} title="Vault" subtitle="Logins, cards and contact info your bots can use." onPress={() => router.push('/vault')} />
        <Row icon="checkmark.shield" iconColor={TINT.approvals} title="Approvals" subtitle="When bots ask first, and what they may do without asking." onPress={() => router.push('/approval-rules')} />
      </Card>
      {stealth ? (
        <>
          <Label>Bots' browser</Label>
          <Card>
            <Row title="Harder for shops to detect" chevron={false}
              subtitle="Lets shops like Noon, Namshi and Zara load for the bots."
              right={<Switch value={stealth.on} onValueChange={(on) => {
                setStealth({ on })
                hub.rest('/api/browser-stealth', { on }).then(() => haptic('selection'), () => setStealth({ on: !on }))
              }} />} />
          </Card>
        </>
      ) : null}
    </>
  )
}

function PcPage({ health, host, onPaired }: { health: Health | null; host: string | null; onPaired: () => void }) {
  const colors = useColors()
  const s = useStyles()
  const conn = useGroove((s) => s.conn)
  const pair = useGroove((s) => s.pair)
  const [pairing, setPairing] = useState(conn === 'demo' || conn === 'unpaired' || conn === 'unauthorized')
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (value = link) => {
    setBusy(true)
    setError('')
    try {
      await pair(value)
      haptic('success')
      onPaired()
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
  return (
    <>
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
    </>
  )
}

function AboutPage() {
  const colors = useColors()
  const s = useStyles()
  const update = useUpdates()
  return (
    <>
    <Card icons>
      <Row icon="info.circle" iconColor={TINT.info} title="Version" value={`${versionLine(Constants.expoConfig?.version ?? '')}${BETA ? ' · Beta' : ''}`} chevron={false} />
      <Row icon="clock.arrow.circlepath" iconColor={TINT.history} title="Version history" subtitle="What each version brought" onPress={() => router.push('/versions')} />
      {update.state === 'available' ? (
        <Row icon="arrow.down.circle" iconColor={TINT.update} title={update.version ? `Version ${update.version} is ready` : 'New update available'}
          subtitle={update.fromPc ? 'Sent from your PC. Tap Update to install it and restart.' : update.notes[0] ?? 'Tap to download it from your PC and restart.'}
          right={<Text style={s.link}>Update</Text>} chevron={false} onPress={() => void update.install()} />
      ) : (
        <Row icon="arrow.down.circle" iconColor={TINT.update} title={UPDATE_LABEL[update.state]}
          subtitle={update.state === 'error' ? 'Your PC could not be reached. Check Tailscale is on.' : update.state === 'off' ? 'Updates arrive in the installed app, not in this preview.' : 'Your PC sends new versions here. Nothing installs until you tap Update.'}
          right={update.state === 'checking' || update.state === 'downloading' ? <ActivityIndicator color={colors.text3} /> : undefined}
          chevron={false} onPress={updatesOn && update.state !== 'checking' && update.state !== 'downloading' ? () => void update.check() : undefined} />
      )}
    </Card>
    {/* The PC's own update, the same steps as its Settings > About (feat/update-flow). */}
    <PcUpdate />
    </>
  )
}

/** Forget this PC: the red row at the bottom, where ChatGPT has Log out. */
function Forget(): ReactNode {
  const forget = useGroove((s) => s.forget)
  return (
    <Animated.View layout={layout}>
      <Card icons>
        <Row icon="rectangle.portrait.and.arrow.right" title="Forget this PC" danger chevron={false} onPress={() => {
          const go = () => { haptic('selection'); void forget() }
          if (Platform.OS === 'ios') Alert.alert('Forget this PC?', 'The phone shows demo data until you pair again.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Forget', style: 'destructive', onPress: go }])
          else go()
        }} />
      </Card>
    </Animated.View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.sheet },
  page: { backgroundColor: colors.sheet, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 16, shadowOffset: { width: -4, height: 0 } },
  content: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 48, gap: 16 },
  me: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.controlStrong, alignItems: 'center', justifyContent: 'center' },
  meText: { color: colors.text, fontFamily: font.semibold, fontSize: 13.5, fontWeight: '600' },
  promo: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: colors.group, borderRadius: 24, padding: 18 },
  promoTitle: { color: colors.text, fontFamily: font.semibold, fontSize: 17, fontWeight: '600' },
  promoText: { color: colors.text2, fontFamily: font.text, fontSize: 15, lineHeight: 20 },
  promoButton: { height: 44, paddingHorizontal: 22, borderRadius: 22, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  promoButtonText: { color: colors.onPrimary, fontFamily: font.semibold, fontSize: 17, fontWeight: '600' },
  hero: { alignItems: 'center', gap: 6, paddingVertical: 10 },
  heroFace: { width: 76, height: 76, borderRadius: 38, backgroundColor: colors.controlStrong, alignItems: 'center', justifyContent: 'center' },
  heroText: { color: colors.text, fontFamily: font.semibold, fontSize: 28, fontWeight: '600' },
  heroName: { color: colors.text, fontFamily: font.semibold, fontSize: 22, fontWeight: '600', marginTop: 6 },
  heroSub: { color: colors.text3, fontFamily: font.text, fontSize: 15 },
  note: { color: colors.text3, fontFamily: font.text, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 20 },
  toggle: { color: colors.text3, fontFamily: font.text, fontSize: 16.5 },
  link: { color: '#0a84ff', fontFamily: font.semibold, fontSize: 16.5, fontWeight: '600' },
  pairBox: { backgroundColor: colors.group, borderRadius: 24, paddingTop: 4 },
  help: { color: colors.text2, fontFamily: font.text, fontSize: 15, lineHeight: 21, padding: 18, paddingBottom: 10 },
  input: { marginHorizontal: 16, paddingHorizontal: 14, height: 46, borderRadius: 14, backgroundColor: colors.surface2, color: colors.text, fontFamily: font.text, fontSize: 16.5 },
  actions: { flexDirection: 'row', gap: 10, padding: 16 },
  button: { flex: 1, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.controlStrong },
  primary: { backgroundColor: colors.text },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
  buttonText: { color: colors.text, fontFamily: font.semibold, fontSize: 17, fontWeight: '600' },
  error: { color: colors.danger, fontFamily: font.text, fontSize: 15, paddingHorizontal: 16, paddingBottom: 16 },
  version: { color: colors.text4, fontFamily: font.text, fontSize: 13, textAlign: 'center', marginTop: 4 },
}))
