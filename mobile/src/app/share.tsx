/**
 * "Send to Ghost Bot" from the iPhone share sheet lands here.
 *
 * - The Ghost Bot share extension (targets/share) saves what was shared in the App Group and opens
 *   groovebot://share?inbox=<id>&profile=<bot>. The text and files go straight into that bot's composer (Home for the
 *   main bot), and the composer uploads the files with a thumbnail and a spinner: before, this screen waited for the
 *   upload, which could hang with nothing arriving (KHA-50, KHA-51). Without a profile you pick the bot here.
 * - "Send to Sauron" (KHA-124) opens groovebot://share?inbox=<id>&router=1&note=…: the router picks the bot (or the
 *   @name in the note does), a routed thread opens, and the shared text goes out at once. Files go into that thread's
 *   composer, which uploads them, so you press Send there.
 * - The older Shortcut uploads the file itself (profile "shared") and opens groovebot://share?id=…&name=…&mime=…&size=….
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text } from 'react-native'
import { homeBot } from '@shared/lib/home'
import { router, useLocalSearchParams } from 'expo-router'
import type { Attachment } from '@shared/types'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { firstTime, readInbox, takeInbox, type InboxItem } from '../lib/extensions'
import { openChatFromLink } from '../lib/openFromLink'
import { Sheet } from '../components/SheetHeader'
import { Avatar } from '../components/Avatar'
import { Card, Label, Row } from '../components/Grouped'
import { routeMessage, sendFeedback, startRouted, useRouter, type RouteDecision } from '../lib/router'
import { threadKey, useThreads } from '../lib/threads'
import { themedStyles } from '../theme'

type Params = { id?: string; name?: string; mime?: string; size?: string; text?: string; inbox?: string; profile?: string; router?: string; note?: string }

/** A file the old Shortcut already uploaded. */
function shortcutFile(params: Params): Attachment | null {
  if (!params.id || !/^[\w-]{6,80}$/.test(params.id)) return null
  return {
    id: params.id, name: String(params.name || 'Shared file').slice(0, 120), mime: String(params.mime || 'application/octet-stream'),
    size: Number(params.size) || 0, url: `/api/upload/${params.id}`,
  }
}

function describe(inbox: InboxItem | null, file: Attachment | null, text: string): string {
  const files = inbox?.files ?? []
  if (files.length) {
    const photos = files.every((f) => f.mime.startsWith('image/'))
    if (files.length === 1) return photos ? '1 photo' : files[0]!.name
    return `${files.length} ${photos ? 'photos' : 'files'}`
  }
  if (file) return file.name
  return text ? `“${text.slice(0, 80)}”` : 'Nothing was shared.'
}

export default function ShareTo() {
  const s = useStyles()
  const params = useLocalSearchParams<Params>()
  const bots = useGroove((s) => s.bots)
  const shareTo = useGroove((s) => s.shareTo)
  const visible = useMemo(() => bots.filter((b) => !b.hidden), [bots])
  const inboxId = params.inbox ? String(params.inbox) : ''
  const inbox = useMemo(() => (inboxId ? readInbox(inboxId) : null), [inboxId])
  const file = inboxId ? null : shortcutFile(params)
  const text = String(inbox?.text ?? params.text ?? '').slice(0, 8000)
  const started = useRef(false)
  const checked = useRef(false)

  const pick = (profile: string) => {
    if (started.current) return
    started.current = true
    haptic('selection')
    const taken = inboxId ? takeInbox(inboxId) : null
    shareTo(profile, file ? [file] : [], String(taken?.text ?? text).slice(0, 8000), taken?.files ?? [])
    openChatFromLink(profile)
  }

  // "Send to Sauron": the router picks the bot.
  const routerName = useRouter((st) => st.settings.name)
  const [routed, setRouted] = useState<{ kind: 'busy' } | { kind: 'answer'; text: string } | { kind: 'ask'; d: RouteDecision; task: string } | { kind: 'error'; text: string }>()
  const giveTo = async (profile: string, task: string, d: RouteDecision, reason: string) => {
    const taken = inboxId ? takeInbox(inboxId) : null
    const picks = taken?.files ?? []
    if (!picks.length && !file) {
      await startRouted({ profile, task, tier: d.tier, model: d.bot === profile ? d.model?.model : undefined, reason, by: routerName })
      router.back()
      return
    }
    // With files: open the routed thread with everything in its composer; the composer uploads them.
    const threads = useThreads.getState()
    const key = await threads.create(profile, task.slice(0, 80))
    const id = key.slice(profile.length + 1)
    void threads.update(profile, id, { route: { by: routerName, model: d.bot === profile ? d.model?.model ?? '' : '', reason, tier: d.tier ?? '' } }).catch(() => {})
    shareTo(threadKey(profile, id), file ? [file] : [], task, picks)
    openChatFromLink(key)
  }
  const toRouter = async () => {
    if (started.current) return
    started.current = true
    setRouted({ kind: 'busy' })
    const note = String(params.note ?? '').trim()
    const task = [note, text].filter(Boolean).join('\n\n') || describe(inbox, file, text)
    const home = homeBot(visible)?.profile ?? visible[0]?.profile ?? ''
    try {
      const d = await routeMessage(task, home)
      if (d.kind === 'answer') setRouted({ kind: 'answer', text: d.answer ?? '' })
      else if (d.kind === 'ask' && d.options?.length) setRouted({ kind: 'ask', d, task: d.task || task })
      else await giveTo(d.bot ?? home, d.task || task, d, d.reason ?? '')
    } catch (e) {
      setRouted({ kind: 'error', text: `${routerName} couldn't route that: ${(e as Error).message}. Pick a bot instead.` })
      started.current = false
    }
  }

  // The share extension already asked which bot. It sends the link twice (the link itself, and a copy in the App
  // Group in case iOS didn't open the app): the second one just closes.
  const chosen = params.profile ? String(params.profile) : ''
  useEffect(() => {
    if (checked.current) return
    checked.current = true
    if (inboxId && !firstTime(inboxId)) { if (router.canGoBack()) router.back(); return }
    if (chosen && inbox) pick(chosen)
    else if (params.router && inbox) void toRouter()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, inbox])

  const hasSomething = !!(file || text || inbox?.files.length)
  const gone = !!inboxId && !inbox
  return (
    <Sheet half title="Send to" contentStyle={s.content}>
      <Text style={s.what} numberOfLines={2}>{gone ? 'This was already sent.' : describe(inbox, file, text)}</Text>
      {routed?.kind === 'busy' && <ActivityIndicator style={s.spinner} />}
      {routed?.kind === 'answer' && <Text style={s.what}>{routed.text}</Text>}
      {routed?.kind === 'error' && <Text style={s.error}>{routed.text}</Text>}
      {routed?.kind === 'ask' && (
        <>
          <Label>{`${routerName}: who should take it?`}</Label>
          <Card>
            {(routed.d.options ?? []).map((o) => {
              const b = visible.find((x) => x.profile === o.bot)
              return <Row key={o.bot} left={b ? <Avatar bot={b} size={34} /> : undefined} title={o.name}
                onPress={() => { sendFeedback('picked', o.bot); void giveTo(o.bot, routed.task, routed.d, 'you picked') }} />
            })}
          </Card>
        </>
      )}
      {hasSomething && !chosen && (!routed || routed.kind === 'error') ? (
        <>
          <Label>Pick a bot</Label>
          <Card>
            {visible.map((b) => <Row key={b.profile} left={<Avatar bot={b} size={34} />} title={b.name} subtitle={b.role || undefined} onPress={() => pick(b.profile)} />)}
          </Card>
        </>
      ) : null}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { padding: 16, gap: 8, paddingBottom: 40 },
  what: { color: colors.text, fontSize: 16, fontWeight: '600', marginBottom: 6, paddingHorizontal: 4 },
  error: { color: colors.danger, fontSize: 14, paddingHorizontal: 4 },
  spinner: { marginTop: 24 },
}))
