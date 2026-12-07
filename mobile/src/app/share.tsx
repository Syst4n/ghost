/**
 * "Send to Ghost Bot" from the iPhone share sheet lands here.
 *
 * - The Ghost Bot share extension (targets/share) saves what was shared in the App Group and opens
 *   groovebot://share?inbox=<id>&profile=<bot>. The files are uploaded to the PC here, then wait in that bot's composer
 *   with the text. Without a profile (no bot list yet) you pick the bot here.
 * - The older Shortcut uploads the file itself (profile "shared") and opens groovebot://share?id=…&name=…&mime=…&size=….
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import type { Attachment } from '@shared/types'
import { useGroove } from '../lib/store'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { clearInbox, readInbox, type InboxItem } from '../lib/extensions'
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
  if (inbox?.files.length === 1) return inbox.files[0]!.name
  if (inbox && inbox.files.length > 1) return `${inbox.files.length} files`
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const started = useRef(false)

  const pick = async (profile: string) => {
    if (started.current) return
    started.current = true
    haptic('selection')
    setBusy(true)
    setError('')
    try {
      const files = file ? [file] : await Promise.all((inbox?.files ?? []).map((f) => hub.upload(profile, f)))
      shareTo(profile, files, text)
      if (inboxId) clearInbox(inboxId)
      router.replace({ pathname: '/chat/[profile]', params: { profile } })
    } catch (e) {
      started.current = false
      setBusy(false)
      setError(`Couldn't send it to your PC: ${(e as Error).message}. Check the PC is on, then pick the bot again.`)
    }
  }

  // The share extension already asked which bot.
  const chosen = params.profile ? String(params.profile) : ''
  useEffect(() => {
    if (chosen && inbox) void pick(chosen)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, inbox])

  const hasSomething = !!(file || text || inbox?.files.length)
  const gone = !!inboxId && !inbox
  return (
    <Sheet half title="Send to" contentStyle={s.content}>
      <Text style={s.what} numberOfLines={2}>{gone ? 'This was already sent.' : describe(inbox, file, text)}</Text>
      {error ? <Text style={s.error}>{error}</Text> : null}
      {busy ? <ActivityIndicator style={s.spinner} /> : hasSomething ? (
        <>
          <Label>Pick a bot</Label>
          <Card>
            {visible.map((b) => <Row key={b.profile} left={<Avatar bot={b} size={34} />} title={b.name} subtitle={b.role || undefined} onPress={() => void pick(b.profile)} />)}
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
