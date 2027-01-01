/**
 * Connect apps, like Grok Bot's sheet: a count of what is connected, chips by category, one row per
 * app with a Connect button, and a glass search field at the bottom. Hosted apps (Gmail, Notion…) are
 * connected once on the PC's Hermes account and shared by every bot; the last group is the MCP
 * servers on the main bot, which can be switched on and off.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ActivityIndicator, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import Animated, { ReduceMotion } from 'react-native-reanimated'
import { softIn, softMove, softOut } from '../lib/soft'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Image } from 'expo-image'
import * as WebBrowser from 'expo-web-browser'
import type { ConnectorsData } from '@shared/types'
import { logoPath, logoSite, whoLine, type WhoHas } from '@shared/lib/connectors'
import { Avatar } from '../components/Avatar'
import { useGroove } from '../lib/store'
import { keptRead, read } from '../lib/settingsReads'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { Chips } from '../components/Chips'
import { Sheet } from '../components/SheetHeader'
import { Glass } from '../components/Glass'
import { Icon } from '../components/Icon'
import { PressScale } from '../components/Motion'
import { size, useColors, themedStyles } from '../theme'

type Hosted = ConnectorsData['hosted'][number]
type Authorization = { operation?: string; connectUrl?: string; state?: string; settled: boolean; detail?: string }

const TILE = ['#905AFB', '#1884FC', '#FC2C3E', '#E8A33D', '#35C28B', '#6C5CE0', '#2BC4D6', '#FF6FB1']
const tint = (name: string) => TILE[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % TILE.length]!
const motion = ReduceMotion.System
/** The last answer per bot, so the screen opens filled in and refreshes behind the scenes. */
const cache = new Map<string, ConnectorsData>()

function Logo({ src, name }: { src?: string | null; name: string }) {
  const s = useStyles()
  const [broken, setBroken] = useState(false)
  if (src && !broken) return <Image source={src} style={s.logo} contentFit="contain" onError={() => setBroken(true)} />
  return <View style={[s.logo, { backgroundColor: tint(name) }]}><Text style={s.logoText}>{name.slice(0, 1).toUpperCase()}</Text></View>
}

function ConnectButton({ state, onPress }: { state: 'connect' | 'connected' | 'busy'; onPress: () => void }) {
  const colors = useColors()
  const s = useStyles()
  return (
    <PressScale onPress={onPress} disabled={state === 'busy'} scaleTo={0.94} style={[s.btn, state === 'connected' && s.btnDone]}
      accessibilityRole="button" accessibilityLabel={state === 'connected' ? 'Connected' : 'Connect'}>
      {state === 'busy' ? <ActivityIndicator size="small" color={colors.text} /> : (
        <Text style={[s.btnText, state === 'connected' && s.btnTextDone]}>{state === 'connected' ? 'Connected' : 'Connect'}</Text>
      )}
    </PressScale>
  )
}

/** Every connector and plugin with the bots that use it; open one to switch it off for some of them (as on the PC). */
function WhoUses({ query }: { query: string }) {
  const colors = useColors()
  const s = useStyles()
  const bots = useGroove((st) => st.bots)
  const [rows, setRows] = useState<WhoHas[]>(() => keptRead<{ connectors?: WhoHas[] }>('/api/connectors/overview')?.connectors ?? [])
  const [open, setOpen] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(() => read<{ connectors?: WhoHas[] }>('/api/connectors/overview').then((d) => setRows(d.connectors ?? []), () => {}), [])
  useEffect(() => { void load() }, [load])
  const nameOf = (p: string) => bots.find((b) => b.profile === p)?.name ?? p
  const turn = (row: WhoHas, profile: string, on: boolean) => {
    haptic('selection')
    setError('')
    setRows((all) => all.map((r) => (r.name === row.name && r.kind === row.kind ? { ...r, bots: r.bots.map((b) => (b.profile === profile ? { ...b, on } : b)) } : r)))
    const done = row.kind === 'plugin' ? hub.rest('/api/connectors/plugin', { profile, name: row.name, action: on ? 'enable' : 'disable' })
      : hub.rest('/api/connectors/toggle', { profile, kind: 'mcp', name: row.name, enabled: on })
    done.catch((e) => { setError((e as Error).message); void load() })
  }
  const shown = rows.filter((r) => !query || r.name.toLowerCase().includes(query))
  if (!shown.length) return null
  return (
    <>
      <Text style={s.group}>Who uses what</Text>
      {!!error && <Text style={s.error}>{error}</Text>}
      {shown.map((r) => {
        const id = `${r.kind}:${r.name}`
        const site = logoSite(r.name, r.site)
        return (
          <View key={id}>
            <Pressable style={s.row} accessibilityRole="button" accessibilityState={{ expanded: open === id }} onPress={() => { haptic('selection'); setOpen(open === id ? '' : id) }}>
              <Logo src={site ? hub.media(logoPath(site)) : null} name={r.name} />
              <View style={s.rowBody}>
                <Text style={s.name} numberOfLines={1}>{r.name}</Text>
                <Text style={s.desc} numberOfLines={2}>{whoLine(r, nameOf)}</Text>
              </View>
              <Icon name={open === id ? 'chevron.up' : 'chevron.down'} size={14} color={colors.text3} />
            </Pressable>
            {open === id && r.bots.map((w) => {
              const b = bots.find((x) => x.profile === w.profile)
              return b && (
                <View key={w.profile} style={[s.row, s.whoRow]}>
                  <Avatar bot={b} size={28} />
                  <View style={s.rowBody}>
                    <Text style={s.name}>{b.name}</Text>
                    {!w.signedIn && w.on !== false ? <Text style={[s.desc, { color: colors.warn }]}>Needs sign-in on the PC</Text> : null}
                  </View>
                  <Switch value={w.on !== false} accessibilityLabel={`${r.name} for ${b.name}`} onValueChange={(v) => turn(r, w.profile, v)} />
                </View>
              )
            })}
          </View>
        )
      })}
    </>
  )
}

/** Also drawn as a page inside Settings (settings/index.tsx). */
export default function ConnectApps() {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const main = useGroove((st) => st.bots.find((b) => b.featured) ?? st.bots.find((b) => b.profile === 'default'))
  const profile = main?.profile ?? 'default'
  const [data, setDataRaw] = useState<ConnectorsData | null>(() => cache.get(profile) ?? null)
  const setData: typeof setDataRaw = (v) => setDataRaw((d) => {
    const next = typeof v === 'function' ? v(d) : v
    if (next) cache.set(profile, next)
    return next
  })
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState('')
  const [auth, setAuth] = useState<(Authorization & { slug: string }) | null>(null)
  const opened = useRef('')

  const [loading, setLoading] = useState(false)
  const load = useCallback(async () => {
    setLoading(true)
    try {
      setData(await hub.rest<ConnectorsData>(`/api/connectors?profile=${encodeURIComponent(profile)}`, undefined, undefined, 25000))
      setError('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile])
  useEffect(() => { void load() }, [load])

  const openSignIn = (url: string) => {
    if (opened.current === url) return
    opened.current = url
    void WebBrowser.openBrowserAsync(url, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET, controlsColor: '#ffffff' }).catch(() => {})
  }

  const connect = async (app: Hosted, reconnect = false) => {
    setBusy(app.slug)
    try {
      const res = await hub.rest<Authorization>('/api/connectors/connect', { slug: app.slug, reconnect })
      if (res.connectUrl) openSignIn(res.connectUrl)
      if (res.settled) {
        if (res.state === 'connected') haptic('success')
        await load()
      } else {
        setAuth({ ...res, slug: app.slug })
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }

  // Hermes finishes sign-in on its side; check every 2.5 s until it settles (about 2.5 minutes at most).
  useEffect(() => {
    if (!auth?.operation || auth.settled) return
    let tries = 0
    const timer = setInterval(async () => {
      tries += 1
      try {
        const res = await hub.rest<Authorization>('/api/connectors/connect', { operation: auth.operation })
        if (res.connectUrl) openSignIn(res.connectUrl)
        if (res.settled || tries > 60) {
          clearInterval(timer)
          setAuth(null)
          if (res.state === 'connected') haptic('success')
          await load()
        }
      } catch {
        clearInterval(timer)
        setAuth(null)
      }
    }, 2500)
    return () => clearInterval(timer)
  }, [auth, load])

  const toggleServer = async (name: string, enabled: boolean) => {
    setData((d) => d && { ...d, connectors: d.connectors.map((c) => c.name === name ? { ...c, enabled } : c) })
    try {
      await hub.rest('/api/connectors/toggle', { profile, kind: 'mcp', name, enabled })
    } catch (e) {
      setError((e as Error).message)
      void load()
    }
  }

  const hosted = data?.hosted ?? []
  const servers = data?.connectors ?? []
  // Apps only, so the count matches Settings; PC servers have their own switches below.
  const connectedCount = hosted.filter((a) => a.connected).length
  const chips = useMemo(() => [
    { id: 'all', label: 'All' },
    { id: 'connected', label: 'Connected' },
    ...[...new Set(hosted.map((a) => a.category || 'Other'))].sort().map((c) => ({ id: `cat:${c}`, label: c })),
    ...(servers.length ? [{ id: 'pc', label: 'On your PC' }] : []),
  ], [hosted, servers.length])

  const q = query.trim().toLowerCase()
  const match = (text: string) => !q || text.toLowerCase().includes(q)
  const apps = hosted.filter((a) => match(`${a.name} ${a.description} ${a.category}`) &&
    (filter === 'all' || (filter === 'connected' ? a.connected : filter === `cat:${a.category || 'Other'}`)))
  const suggested = apps.filter((a) => !a.connected)
  const linked = apps.filter((a) => a.connected)
  const showServers = (filter === 'all' || filter === 'pc' || filter === 'connected')
  const pcServers = servers.filter((c) => match(c.name) && (filter !== 'connected' || c.enabled))

  const appRow = (a: Hosted) => (
    <Animated.View key={a.slug} entering={softIn} exiting={softOut} layout={softMove} style={s.row}>
      <Logo src={a.logo} name={a.name} />
      <View style={s.rowBody}>
        <Text style={s.name} numberOfLines={1}>{a.name}</Text>
        <Text style={s.desc} numberOfLines={2}>{a.status && a.status !== 'connected' && !a.connected ? a.status : a.description}</Text>
      </View>
      <ConnectButton state={busy === a.slug || auth?.slug === a.slug ? 'busy' : a.connected ? 'connected' : 'connect'}
        onPress={() => { haptic('selection'); void connect(a, a.connected) }} />
    </Animated.View>
  )

  return (
    <Sheet title="Connectors & Plugins" contentStyle={s.content}
      below={<Chips items={chips} value={filter} onChange={setFilter} />}
      footer={
        <View style={[s.dock, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <Glass style={s.search} interactive>
            <Icon name="magnifyingglass" size={17} color={colors.text2} />
            <TextInput style={s.searchInput} value={query} onChangeText={setQuery} placeholder="Search apps" placeholderTextColor={colors.text3}
              keyboardAppearance={colors.scheme} returnKeyType="search" autoCorrect={false} />
          </Glass>
        </View>
      }>
        {auth && (
          <Animated.View entering={softIn} style={s.notice}>
            <ActivityIndicator size="small" color={colors.text2} />
            <Text style={s.noticeText}>{auth.connectUrl ? 'Finish signing in on the page that opened. This updates on its own.' : 'Getting the sign-in page ready on your PC…'}</Text>
          </Animated.View>
        )}
        {!!error && (
          <View style={s.errorRow}>
            <Text style={[s.error, s.errorText]}>{error}</Text>
            <PressScale onPress={() => { haptic('selection'); setError(''); void load() }} disabled={loading} scaleTo={0.94} style={s.btn}
              accessibilityRole="button" accessibilityLabel="Try again">
              {loading ? <ActivityIndicator size="small" color={colors.text} /> : <Text style={s.btnText}>Try again</Text>}
            </PressScale>
          </View>
        )}
        {!!data?.hostedError && <Text style={s.error}>{data.hostedError}</Text>}
        {!data && !error && <ActivityIndicator style={{ marginTop: 40 }} color={colors.text3} />}

        {(filter === 'all' || filter === 'pc') && <WhoUses query={q} />}
        {suggested.length > 0 && <Text style={s.group}>{filter === 'all' ? 'For you' : 'Available'}</Text>}
        {suggested.map(appRow)}
        {linked.length > 0 && <Text style={s.group}>Connected · {connectedCount}</Text>}
        {linked.map(appRow)}

        {showServers && pcServers.length > 0 && (
          <>
            <Text style={s.group}>On your PC · {main?.name ?? 'main bot'}</Text>
            {pcServers.map((c) => (
              <View key={c.name} style={s.row}>
                <Logo src={logoSite(c.name) ? hub.media(logoPath(logoSite(c.name)!)) : null} name={c.name} />
                <View style={s.rowBody}>
                  <Text style={s.name} numberOfLines={1}>{c.name}</Text>
                  <Text style={[s.desc, c.oauth && !c.signedIn && { color: colors.warn }]} numberOfLines={1}>
                    {c.oauth && !c.signedIn ? 'Needs sign-in on the PC · no tools yet' : `${c.enabled ? 'On' : 'Off'} · MCP server`}
                  </Text>
                </View>
                <Switch value={c.enabled} onValueChange={(v) => { haptic('selection'); void toggleServer(c.name, v) }} />
              </View>
            ))}
          </>
        )}
        {data && !apps.length && !(showServers && pcServers.length) && (
          <Text style={s.empty}>{q ? `No apps match “${query.trim()}”.` : 'Nothing here yet.'}</Text>
        )}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { paddingHorizontal: 0, gap: 0 },
  count: { height: size.button, borderRadius: size.button / 2, paddingHorizontal: 16, justifyContent: 'center' },
  countText: { color: colors.text, fontSize: 15, fontWeight: '500' },
  group: { color: colors.text, fontSize: 17, fontWeight: '600', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 10, minHeight: 66 },
  whoRow: { paddingLeft: 74, minHeight: 50, paddingVertical: 5 },
  rowBody: { flex: 1, gap: 2 },
  logo: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  logoText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  name: { color: colors.text, fontSize: 17 },
  desc: { color: colors.text3, fontSize: 13.5, lineHeight: 18 },
  btn: { height: 34, minWidth: 92, paddingHorizontal: 14, borderRadius: 17, backgroundColor: colors.controlStrong, alignItems: 'center', justifyContent: 'center' },
  btnDone: { backgroundColor: 'transparent', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong },
  btnText: { color: colors.text, fontSize: 14.5, fontWeight: '600' },
  btnTextDone: { color: colors.text3, fontWeight: '500' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginTop: 6, padding: 14, borderRadius: 18, backgroundColor: colors.group },
  noticeText: { color: colors.text2, fontSize: 14, flex: 1, lineHeight: 19 },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingRight: 20, paddingTop: 10 },
  errorText: { flex: 1, paddingTop: 0 },
  error: { color: colors.danger, fontSize: 14, paddingHorizontal: 20, paddingTop: 10 },
  empty: { color: colors.text3, textAlign: 'center', marginTop: 40, fontSize: 15 },
  dock: { paddingHorizontal: size.edge, paddingTop: 8 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, height: size.dock, borderRadius: size.dock / 2, paddingHorizontal: 18 },
  searchInput: { flex: 1, color: colors.text, fontSize: 17, height: size.dock },
}))
