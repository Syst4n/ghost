/**
 * "Send to Ghost Bot" from the iPhone share sheet lands here.
 *
 * - The Ghost Bot share extension (targets/share) saves what was shared in the App Group and opens
 *   groovebot://share?inbox=<id>&profile=<bot>. The text and files go straight into that bot's composer (Home for the
 *   main bot), and the composer uploads the files with a thumbnail and a spinner: before, this screen waited for the
 *   upload, which could hang with nothing arriving (KHA-50, KHA-51). Without a profile you pick the bot here.
 * - The older Shortcut uploads the file itself (profile "shared") and opens groovebot://share?id=…&name=…&mime=…&size=….
 */
import { useEffect, useMemo, useRef } from 'react'
import { StyleSheet, Text } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import type { Attachment } from '@shared/types'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { firstTime, readInbox, takeInbox, type InboxItem } from '../lib/extensions'
import { openChatFromLink } from '../lib/openFromLink'
import { Sheet } from '../components/SheetHeader'
import { Avatar } from '../components/Avatar'
import { Card, Label, Row } from '../components/Grouped'
import { themedStyles } from '../theme'

type Params = { id?: string; name?: string; mime?: string; size?: string; text?: string; inbox?: string; profile?: string }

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

  // The share extension already asked which bot. It sends the link twice (the link itself, and a copy in the App
  // Group in case iOS didn't open the app): the second one just closes.
  const chosen = params.profile ? String(params.profile) : ''
  useEffect(() => {
    if (checked.current) return
    checked.current = true
    if (inboxId && !firstTime(inboxId)) { if (router.canGoBack()) router.back(); return }
    if (chosen && inbox) pick(chosen)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, inbox])

  const hasSomething = !!(file || text || inbox?.files.length)
  const gone = !!inboxId && !inbox
  return (
    <Sheet half title="Send to" contentStyle={s.content}>
      <Text style={s.what} numberOfLines={2}>{gone ? 'This was already sent.' : describe(inbox, file, text)}</Text>
      {hasSomething && !chosen ? (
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
