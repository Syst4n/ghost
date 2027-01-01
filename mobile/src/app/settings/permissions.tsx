/** Settings > Permissions on iPhone: every bot, what it may do without asking, and the yeses that still count.
 *  Twin of the PC's components/Permissions.tsx; the words and rules are in @shared/lib/permissions. */
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { permissionSummary, permissionsFrom, grantLine, grantScope, type BotPermissions } from '@shared/lib/permissions'
import { useGroove } from '../../lib/store'
import { hub } from '../../lib/hub'
import { keptRead, read } from '../../lib/settingsReads'
import { haptic } from '../../lib/haptics'
import { pickActing, pickComputer, actingLabel, computerLabel } from '../../lib/permissions'
import { Avatar } from '../../components/Avatar'
import { Card, Label, Row } from '../../components/Grouped'
import { Sheet } from '../../components/SheetHeader'
import { useColors, themedStyles, font } from '../../theme'

const rowsOf = (r: { bots?: unknown[] }) => (r.bots ?? []).map(permissionsFrom).filter((p): p is BotPermissions => p !== null)

export default function PermissionsScreen() {
  const colors = useColors()
  const s = useStyles()
  const bots = useGroove((st) => st.bots)
  const { profile: only } = useLocalSearchParams<{ profile?: string }>()
  const [rows, setRows] = useState<BotPermissions[] | null>(() => { const r = keptRead<{ bots?: unknown[] }>('/api/permissions'); return r ? rowsOf(r) : null })
  const [error, setError] = useState('')
  const load = useCallback(() => read<{ bots?: unknown[] }>('/api/permissions').then(
    (r) => setRows(rowsOf(r)),
    (e: Error) => setError(e.message)), [])
  useEffect(() => {
    void load()
    return hub.on((msg) => { if (msg.type === 'permissions') void load() })
  }, [load])
  const update = (profile: string, patch: Record<string, unknown>) => {
    hub.rest('/api/abilities', { profile, ...patch }).then((raw) => {
      const next = permissionsFrom(raw)
      if (next) setRows((all) => (all ?? []).map((r) => (r.profile === profile ? next : r)))
      haptic('success')
    }, (e: Error) => Alert.alert('Not saved', e.message))
  }
  const shown = bots.filter((b) => (only ? b.profile === only : !b.hidden)).map((bot) => ({ bot, p: rows?.find((r) => r.profile === bot.profile) })).filter((x) => x.p)
  return (
    <Sheet title="Permissions">
      <Text style={s.hint}>A change counts from the bot's next step, also while it is working. A card from the Vault always follows the Vault's limits.</Text>
      {!!error && <Text style={[s.hint, { color: colors.danger }]}>{error}</Text>}
      {!rows && !error && <ActivityIndicator color={colors.text3} />}
      {shown.map(({ bot, p }) => (
        <Card key={bot.profile}>
          <Row left={<Avatar bot={bot} size={30} />} title={bot.name} value={permissionSummary(p!).text}
            valueColor={permissionSummary(p!).level === 'auto' ? colors.success : permissionSummary(p!).level === 'block' ? colors.danger : undefined} />
          <Row title="Sending and buying" value={actingLabel(p!.acting)} onPress={() => pickActing(bot.name, p!.acting, (patch) => update(bot.profile, patch))} />
          <Row title="Computer steps" value={computerLabel(p!.computer)} onPress={() => pickComputer(bot.name, p!.computer, (patch) => update(bot.profile, patch))} />
          {p!.grants.map((g) => (
            <Row key={`${g.covers}|${g.at}`} title={grantScope(g)} subtitle={grantLine(g)} chevron={false} right={<Text style={s.link}>Ask again</Text>}
              onPress={() => update(bot.profile, { dropGrant: g.covers })} />
          ))}
        </Card>
      ))}
      <Label>Your own rules</Label>
      <Card>
        <Row title="Approval rules" subtitle="Words that always ask, and words that never do" onPress={() => router.push('/settings/approval-rules')} />
      </Card>
      <View style={{ height: 8 }} />
    </Sheet>
  )
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  hint: { color: colors.text3, fontFamily: font.text, fontSize: 14, lineHeight: 19, marginHorizontal: 4 },
  link: { color: '#0a84ff', fontFamily: font.semibold, fontSize: 15 },
}))
