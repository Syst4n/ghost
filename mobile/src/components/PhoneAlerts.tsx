/**
 * Alerts on the iPhone without a paid Apple developer account. Apple only lets apps signed with a paid
 * account receive push, so Ghost Bot sends alerts through the free ntfy app from the App Store: the PC posts to
 * a private topic, Apple's push wakes ntfy, and tapping the alert opens this app on that bot's chat.
 */
import { useEffect, useState } from 'react'
import { ActivityIndicator, Switch, Text, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { Card, Label, Row } from './Grouped'
import { useColors } from '../theme'
import { ntfyStatusText, topicEnds, type LastNtfy } from '@shared/lib/ntfyStatus'

interface Ntfy { enabled?: boolean; topic?: string; server?: string }

export function PhoneAlerts() {
  const colors = useColors()
  const [conf, setConf] = useState<Ntfy | null>(null)
  const [last, setLast] = useState<LastNtfy | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  useEffect(() => {
    load()
  }, [])
  const load = () => hub.rest<{ ntfy?: Ntfy; lastNtfy?: LastNtfy | null }>('/api/notify')
    .then((r) => { setConf(r.ntfy ?? {}); setLast(r.lastNtfy ?? null) }).catch(() => setConf({}))
  const save = async (ntfy: Record<string, unknown>) => {
    setBusy(true)
    try {
      const r = await hub.rest<{ ntfy?: Ntfy }>('/api/notify/prefs', { ntfy })
      setConf(r.ntfy ?? {})
      haptic('success')
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const test = async () => {
    setBusy(true)
    try {
      const r = await hub.rest<{ ntfy?: string[] }>('/api/notify/test', { profile: 'default' })
      setNote(r.ntfy?.some((x) => x.startsWith('ntfy 2'))
        ? `Test sent to …${topicEnds(conf?.topic ?? '').slice(-4)}. Lock the phone: if nothing arrives in a few seconds, the ntfy app is on another topic or its notifications are off.`
        : `Not sent: ${r.ntfy?.join(', ') || 'alerts are off'}`)
      void load()
    } finally {
      setBusy(false)
    }
  }
  const on = !!conf?.enabled
  const server = (conf?.server || 'https://ntfy.sh').replace(/^https?:\/\//, '')
  return (
    <>
      <Label>Alerts on this iPhone</Label>
      <Card>
        <Row title="Bot alerts through ntfy" subtitle="Free, no Apple developer account needed." chevron={false}
          right={conf === null || busy ? <ActivityIndicator size="small" color={colors.text3} />
            : <Switch value={on} onValueChange={(v) => void save({ enabled: v })} />} />
        {on && conf?.topic ? (
          <>
            {/* Just the topic and a test button (Owner, 27 Nov 2026): subscribe to this topic in the free ntfy app. */}
            <Row title="Your private topic" subtitle={`${conf.topic} on ${server}`} chevron={false}
              onPress={() => { void Clipboard.setStringAsync(conf.topic!); haptic('success'); setNote('Topic copied. In the ntfy app tap +, paste it, and subscribe.') }}
              right={<Text style={{ color: colors.text3, fontSize: 15 }}>Copy</Text>} />
            <Row title="Send a test alert" subtitle={ntfyStatusText(last)} chevron={false} onPress={() => void test()}
              right={busy ? <ActivityIndicator size="small" color={colors.text3} /> : <Text style={{ color: colors.text3, fontSize: 15 }}>Test</Text>} />
            <Row title="New private topic" subtitle="Use this only if the topic was ever shared." chevron={false} onPress={() => void save({ newTopic: true })} />
          </>
        ) : null}
      </Card>
      <View style={{ marginHorizontal: 16, marginTop: 6 }}>
        <Text style={{ color: colors.text4, fontSize: 13, lineHeight: 18 }}>
          {note || (on
            ? 'Alerts come while this app is closed. Tapping one opens the bot’s chat here. Keep the topic private.'
            : 'Turn on to get alerts while this app is closed.')}
        </Text>
      </View>
    </>
  )
}
