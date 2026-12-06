/**
 * "Send to Ghost Bot" from the iPhone share sheet. The free Apple account can't add Ghost Bot itself to the share list,
 * so a Shortcut does it: it uploads the shared file to the PC (profile "shared") and opens
 * groovebot://share?id=…&name=…&mime=…&size=…, which lands here. Pick a bot and the file waits in its composer.
 */
import { useMemo } from 'react'
import { StyleSheet, Text } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import type { Attachment } from '@shared/types'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { Sheet } from '../components/SheetHeader'
import { Avatar } from '../components/Avatar'
import { Card, Label, Row } from '../components/Grouped'
import { themedStyles } from '../theme'

export default function ShareTo() {
  const s = useStyles()
  const params = useLocalSearchParams<{ id?: string; name?: string; mime?: string; size?: string; text?: string }>()
  const bots = useGroove((s) => s.bots)
  const shareTo = useGroove((s) => s.shareTo)
  const visible = useMemo(() => bots.filter((b) => !b.hidden), [bots])
  const file: Attachment | null = params.id && /^[\w-]{6,80}$/.test(params.id)
    ? { id: params.id, name: String(params.name || 'Shared file').slice(0, 120), mime: String(params.mime || 'application/octet-stream'),
        size: Number(params.size) || 0, url: `/api/upload/${params.id}` }
    : null
  const text = String(params.text || '').slice(0, 4000)
  const pick = (profile: string) => {
    haptic('selection')
    shareTo(profile, file ? [file] : [], text)
    router.replace({ pathname: '/chat/[profile]', params: { profile } })
  }
  return (
    <Sheet half title="Send to" contentStyle={s.content}>
      <Text style={s.what} numberOfLines={2}>{file ? file.name : text ? `“${text.slice(0, 80)}”` : 'Nothing was shared.'}</Text>
      {(file || text) ? (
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
}))
