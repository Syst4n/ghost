/**
 * The Search page, left of Home: bots, messages, files and routines across every bot. The field sits at the
 * bottom above the bar (thumb reach, as the old search dock did) and rides up with the keyboard.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, type TextInputInstance } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { KeyboardStickyView } from 'react-native-keyboard-controller'
import { router } from 'expo-router'
import { LinearGradient } from 'expo-linear-gradient'
import { ownWhen, sayWhen } from '@shared/lib/routinesPage'
import { plain } from '@shared/lib/chat'
import type { Bot, LibraryItem, Routine } from '@shared/types'
import { hub } from '../lib/hub'
import { Chips } from './Chips'
import { loadOlderHistory, useGroove } from '../lib/store'
import { threadKey } from '../lib/threads'
import { SkeletonRows } from './Skeleton'
import { haptic } from '../lib/haptics'
import { Avatar } from './Avatar'
import { Glass } from './Glass'
import { Icon } from './Icon'
import { DocIcon } from './DocIcon'
import { PressScale } from './Motion'
import { shortWhen } from '../lib/when'
import { DOCK_GAP, DockBackdrop, dockTop } from './TabBar'
import { GlassButton } from './GlassButton'
import { size, useColors, themedStyles } from '../theme'

/** `find`: a message result opens the chat at that message, with the word found (KHA-58). */
function open(profile: string, find?: string) {
  haptic('selection')
  useGroove.getState().openChat(profile)
  router.push({ pathname: '/chat/[profile]', params: find ? { profile, find } : { profile } })
}

type Filter = 'all' | 'messages' | 'bots' | 'files' | 'routines'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'messages', label: 'Messages' }, { id: 'bots', label: 'Bots' },
  { id: 'files', label: 'Files' }, { id: 'routines', label: 'Routines' },
]

type FileHit = LibraryItem & { bot: Bot; size?: number }
type RoutineHit = Routine & { bot: Bot }

/** Files and routines live on the PC per bot; fetch them for every bot when their chip is picked. */
function useRemote(filter: Filter) {
  const bots = useGroove((s) => s.bots)
  const [files, setFiles] = useState<FileHit[] | null>(null)
  const [routines, setRoutines] = useState<RoutineHit[] | null>(null)
  useEffect(() => {
    if (filter !== 'files' && filter !== 'routines') return
    let gone = false
    const visible = bots.filter((b) => !b.hidden)
    const q = (b: Bot) => encodeURIComponent(b.profile)
    if (filter === 'files') {
      void Promise.all(visible.map((b) => useGroove.getState().loadLibrary(b.profile)
        .then((items) => items.map((it) => ({ ...it, bot: b }))).catch(() => [] as FileHit[])))
        .then((rows) => { if (!gone) setFiles(rows.flat().sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))) })
    } else {
      void Promise.all(visible.map((b) => hub.rest<{ routines?: Routine[] }>(`/api/routines?profile=${q(b)}`)
        .then((d) => (d.routines ?? []).map((r) => ({ ...r, bot: b }))).catch(() => [] as RoutineHit[])))
        .then((rows) => { if (!gone) setRoutines(rows.flat()) })
    }
    return () => { gone = true }
  }, [filter, bots])
  const toggle = (r: RoutineHit, enabled: boolean) => {
    setRoutines((list) => list?.map((x) => x.id === r.id && x.bot.profile === r.bot.profile ? { ...x, enabled } : x) ?? null)
    void hub.rest('/api/routines/toggle', { profile: r.bot.profile, id: r.id, enabled }).catch(() => {})
  }
  return { files, routines, toggle }
}

const sizeLabel = (n?: number) => !n ? '' : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`

type Hit = { kind: 'bot'; bot: Bot } | { kind: 'message'; bot: Bot; id: string; text: string; mine: boolean; key: string; thread?: string }

/** One message the hub found (KHA-102): every bot's Bot Chat and threads, searched in Hermes' own index. */
type HubHit = { profile: string; sessionId: string; role: 'user' | 'assistant'; ts: number; snippet: string; threadId?: string; threadTitle?: string }

const HUB_SEARCH_DEBOUNCE_MS = 200

/** The hub's message hits for `query`, or `failed` when the hub can't search (then the loaded messages are searched). */
function useHubSearch(query: string, enabled: boolean): { hits: HubHit[] | null; failed: boolean } {
  const [hits, setHits] = useState<HubHit[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const q = query.trim()
    if (!enabled || q.length < 2) { setHits(null); return }
    let gone = false
    const timer = setTimeout(() => {
      hub.rest<{ hits: HubHit[] }>(`/api/search/messages?q=${encodeURIComponent(q)}`)
        .then((d) => { if (!gone) { setHits(d.hits ?? []); setFailed(false) } })
        .catch(() => { if (!gone) { setHits(null); setFailed(true) } })
    }, HUB_SEARCH_DEBOUNCE_MS)
    return () => { gone = true; clearTimeout(timer) }
  }, [query, enabled])
  return { hits, failed }
}

function useSearch(query: string, filter: Filter): Hit[] {
  const bots = useGroove((s) => s.bots)
  const chats = useGroove((s) => s.chats)
  const wantsMessages = filter !== 'bots' && filter !== 'files' && filter !== 'routines'
  const fromHub = useHubSearch(query, wantsMessages)
  // Without the hub's search: a message search brings in the rest of each loaded chat once, so older messages match.
  const searching = query.trim().length >= 2 && wantsMessages && fromHub.failed
  useEffect(() => {
    if (searching) for (const b of bots) if (!b.hidden) void loadOlderHistory(b.profile, true)
  }, [searching, bots])
  return useMemo(() => {
    const q = query.trim().toLowerCase()
    const visible = bots.filter((b) => !b.hidden)
    const out: Hit[] = []
    if (filter === 'files' || filter === 'routines') return out
    if (filter !== 'messages') {
      for (const bot of visible) if (!q || `${bot.name} ${bot.role}`.toLowerCase().includes(q)) out.push({ kind: 'bot', bot })
    }
    if (filter !== 'bots' && q && fromHub.hits) {
      for (const hit of fromHub.hits) {
        const bot = visible.find((b) => b.profile === hit.profile)
        if (!bot) continue
        out.push({ kind: 'message', bot, id: `${hit.sessionId}:${hit.ts}`, text: hit.snippet, mine: hit.role === 'user',
          key: hit.threadId ? threadKey(hit.profile, hit.threadId) : hit.profile, thread: hit.threadId ? hit.threadTitle || 'Thread' : undefined })
      }
    } else if (filter !== 'bots' && q && fromHub.failed) {
      for (const bot of visible) {
        const items = chats[bot.profile]?.items ?? []
        for (let i = items.length - 1; i >= 0 && out.length < 60; i--) {
          const it = items[i]!
          if ((it.kind === 'user' || it.kind === 'assistant' || it.kind === 'incoming') && it.text.toLowerCase().includes(q)) {
            out.push({ kind: 'message', bot, id: it.id, text: plain(it.text), mine: it.kind === 'user', key: bot.profile })
          }
        }
      }
    }
    return out
  }, [bots, chats, query, filter, fromHub.hits, fromHub.failed])
}

/** A message snippet that starts near the match, so the matched words are visible on one line. */
function around(text: string, q: string) {
  const at = text.toLowerCase().indexOf(q.trim().toLowerCase())
  return at > 40 ? `…${text.slice(at - 30)}` : text
}

/** The snippet with each match of the search in the normal text colour and bold, so you see why it matched (KHA-62). */
function Marked({ text, query, style, mark }: { text: string; query: string; style: object; mark: object }) {
  const q = query.trim()
  if (!q) return <Text style={style} numberOfLines={2}>{text}</Text>
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'))
  return (
    <Text style={style} numberOfLines={2}>
      {parts.map((p, i) => (i % 2 ? <Text key={i} style={mark}>{p}</Text> : p))}
    </Text>
  )
}

function SearchResults({ query, filter, onFilter, bottom, open }: { query: string; filter: Filter; onFilter: (f: Filter) => void; bottom: number; open: (profile: string, find?: string) => void }) {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const hits = useSearch(query, filter)
  const remote = useRemote(filter)
  const q = query.trim().toLowerCase()
  const files = filter !== 'files' ? undefined : remote.files?.filter((f) => !q || `${f.name} ${f.bot.name}`.toLowerCase().includes(q))
  const routines = filter !== 'routines' ? undefined : remote.routines?.filter((r) => !q || `${r.name} ${r.schedule} ${r.bot.name}`.toLowerCase().includes(q))
  const loading = (filter === 'files' && !remote.files) || (filter === 'routines' && !remote.routines)
  const list = filter === 'files' ? files : filter === 'routines' ? routines : null
  return (
    <View style={StyleSheet.absoluteFill}>
      <Chips items={FILTERS} value={filter} onChange={onFilter} style={{ marginTop: insets.top + 8, flexShrink: 0 }} />
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: bottom }}>
        {loading && <SkeletonRows round={false} style={{ marginTop: 8 }} />}
        {files?.map((f) => (
          <PressScale key={`f${f.bot.profile}${f.id}`} onPress={() => open(f.bot.profile)} style={s.hit} accessibilityRole="button" accessibilityLabel={f.name}>
            {f.mime.startsWith('image/')
              ? <View style={s.fileIcon}><Icon name="photo" size={20} color={colors.text2} /></View>
              : <View style={[s.fileIcon, { backgroundColor: 'transparent' }]}><DocIcon name={f.name} mime={f.mime} size={34} /></View>}
            <View style={{ flex: 1 }}>
              <Text style={s.hitName} numberOfLines={1}>{f.name}</Text>
              <Text style={s.hitText} numberOfLines={1}>{[f.source === 'sent' ? `You to ${f.bot.name}` : f.bot.name, sizeLabel(f.size), f.ts ? shortWhen(f.ts) : ''].filter(Boolean).join(' · ')}</Text>
            </View>
          </PressScale>
        ))}
        {routines?.map((r) => (
          <View key={`r${r.bot.profile}${r.id}`} style={s.hit}>
            <Avatar bot={r.bot} size={40} />
            <View style={{ flex: 1 }}>
              <Text style={s.hitName} numberOfLines={1}>{r.name}</Text>
              <Text style={s.hitText} numberOfLines={1}>{sayWhen(ownWhen(r).when)} · {r.bot.name}</Text>
            </View>
            <Switch value={r.enabled} onValueChange={(v) => { haptic('selection'); remote.toggle(r, v) }} />
          </View>
        ))}
        {list && !list.length && <Text style={s.empty}>{q ? `Nothing found for “${query.trim()}”.` : filter === 'files' ? 'No files sent to your bots yet.' : 'No routines yet. Ask a bot to remind you of something.'}</Text>}
        {hits.map((h) => h.kind === 'bot' ? (
          <PressScale key={`b${h.bot.profile}`} onPress={() => open(h.bot.profile)} style={s.hit} accessibilityRole="button" accessibilityLabel={h.bot.name}>
            <Avatar bot={h.bot} size={52} />
            <Text style={s.hitName} numberOfLines={1}>{h.bot.name}</Text>
            <Text style={s.hitKind}>Bot</Text>
          </PressScale>
        ) : (
          <PressScale key={`m${h.id}`} onPress={() => open(h.key, query.trim())} style={s.hit}>
            <Avatar bot={h.bot} size={40} />
            <View style={{ flex: 1 }}>
              <Text style={s.hitName} numberOfLines={1}>{(h.mine ? `You to ${h.bot.name}` : h.bot.name) + (h.thread ? ` · ${h.thread}` : '')}</Text>
              <Marked text={around(h.text, query)} query={query} style={s.hitText} mark={s.hitMark} />
            </View>
          </PressScale>
        ))}
        {!list && !loading && !hits.length && <Text style={s.empty}>{query.trim() ? `Nothing found for “${query.trim()}”.` : 'Type to search your messages.'}</Text>}
      </ScrollView>
    </View>
  )
}


/**
 * Search, opened from Home's search button over the pages (Owner, 8 Dec 2026: no longer a page you swipe to).
 * `onOpen` opens a result's chat over the pages; `onClose` puts Search away (the X beside the field).
 */
export function SearchPage({ active, focusKey, onOpen, onClose }: { active: boolean; focusKey: number; onOpen?: (profile: string, find?: string) => void; onClose?: () => void }) {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const field = useRef<TextInputInstance>(null)
  // Tapping the Search tab puts the cursor in the field; swiping over to the page does not raise the keyboard.
  useEffect(() => { if (focusKey) field.current?.focus() }, [focusKey])
  useEffect(() => { if (!active) field.current?.blur() }, [active])
  const above = dockTop(insets.bottom) + DOCK_GAP
  return (
    <View style={s.screen}>
      <SearchResults query={query} filter={filter} onFilter={setFilter} bottom={above + size.dock + 24} open={onOpen ?? open} />
      {/* Results fade out under the field and the bar. */}
      <LinearGradient colors={[colors.bg + '00', colors.bg + 'f0', colors.bg]} locations={[0, 0.4, 1]} style={[s.fade, { height: above + size.dock + 30 }]} pointerEvents="none" />
      {/* Over the pages, Search shares the dock's black glass background up to its field. */}
      {onClose && <DockBackdrop height={above + size.dock} />}
      <KeyboardStickyView offset={{ closed: 0, opened: above - 8 }} style={[s.fieldWrap, { bottom: above }]}>
        <LinearGradient colors={[colors.bg + '00', colors.bg + 'f2', colors.bg]} locations={[0, 0.45, 1]} style={s.fieldShade} pointerEvents="none" />
        <Glass style={s.searchPill} interactive>
          <Icon name="magnifyingglass" size={17} color={colors.text2} />
          <TextInput
            ref={field}
            style={s.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="Search"
            placeholderTextColor={colors.text3}
            keyboardAppearance={colors.scheme}
            returnKeyType="search"
            autoCorrect={false}
          />
          {query.length > 0 && (
            <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Clear search">
              <Icon name="xmark.circle.fill" size={17} color={colors.text3} />
            </Pressable>
          )}
        </Glass>
        {onClose && <GlassButton icon="xmark" label="Close search" size={size.dock} onPress={onClose} />}
      </KeyboardStickyView>
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  empty: { color: colors.text3, textAlign: 'center', marginTop: 60, fontSize: 15, paddingHorizontal: 32 },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  fieldWrap: { position: 'absolute', left: size.edge, right: size.edge, flexDirection: 'row', alignItems: 'center', gap: size.gap },
  searchPill: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, height: size.dock, borderRadius: size.dock / 2, paddingHorizontal: 18 },
  searchInput: { flex: 1, color: colors.text, fontSize: 16, height: size.dock },
  fileIcon: { width: 40, height: 40, borderRadius: 10, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
  hit: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 10, minHeight: 72 },
  hitName: { color: colors.text, fontSize: 16, flexShrink: 1, flex: 1 },
  hitKind: { color: colors.text4, fontSize: 14 },
  hitText: { color: colors.text3, fontSize: 14, marginTop: 2 },
  hitMark: { color: colors.text, fontWeight: '600' },
  // Behind the field, so results scrolling under it don't show through the glass (KHA-62).
  fieldShade: { position: 'absolute', left: -size.edge, right: -size.edge, top: -28, bottom: -10 },
}))
