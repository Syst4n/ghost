/** Claude and Codex: connect an outside agent (Claude Code, ChatGPT Codex) to the bots through the hub's MCP bridge,
 *  and read the bots setup briefing it gets. Same as Settings > Bots > Claude and Codex on the PC. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { agentBot, type AgentKeys } from '@shared/lib/agents'
import { hub } from '../../lib/hub'
import { haptic } from '../../lib/haptics'
import { Sheet } from '../../components/SheetHeader'
import { Avatar } from '../../components/Avatar'
import { Markdown } from '../../components/Markdown'
import { useColors, themedStyles } from '../../theme'

export default function Agents() {
  const colors = useColors()
  const s = useStyles()
  const [data, setData] = useState<AgentKeys | null>(null)
  const [briefing, setBriefing] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    hub.rest<AgentKeys>('/api/agents/keys').then(setData).catch((e) => setError((e as Error).message))
  }, [])
  const change = async (agent: string, remove = false) => {
    setBusy(agent)
    setError('')
    try {
      setData(await hub.rest<AgentKeys>('/api/agents/keys', { agent, remove }))
      haptic('success')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  const disconnect = (agent: string, name: string) => Alert.alert(`Disconnect ${name}?`, 'Its key stops working at once.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Disconnect', style: 'destructive', onPress: () => void change(agent, true) },
  ])
  const showBriefing = async () => {
    setOpen(!open)
    if (!open && !briefing) {
      try {
        setBriefing((await hub.rest<{ briefing: string }>('/api/agents/briefing')).briefing)
      } catch (e) {
        setBriefing(`Couldn't build the briefing: ${(e as Error).message}`)
      }
    }
  }
  const copy = (text: string) => { void Clipboard.setStringAsync(text); haptic('success') }
  return (
    <Sheet title="Claude and Codex">
      <Text style={s.hint}>Connect Claude Code or ChatGPT Codex to your bots. They read the briefing, send a task, text or files to the bot that owns the job, and get its answer and files back. The task shows in the bot's chat as a message from Claude or Codex.</Text>
      {!data && !error ? <ActivityIndicator color={colors.text3} /> : null}
      {(['claude', 'codex'] as const).map((agent) => {
        const row = data?.agents.find((k) => k.agent === agent)
        const face = agentBot(agent)!
        return (
          <View key={agent} style={s.card}>
            <View style={s.head}>
              <Avatar bot={face} size={26} />
              <View style={{ flex: 1 }}>
                <Text style={s.title}>{face.name}{agent === 'claude' ? ' Code' : ''}</Text>
                <Text style={s.sub}>{row ? (row.lastUsed ? 'Connected' : 'Key ready, not used yet') : 'Not connected'}</Text>
              </View>
              <Pressable disabled={!data || busy === agent} onPress={() => row ? disconnect(agent, face.name) : void change(agent)}
                style={({ pressed }) => [s.btn, pressed && { opacity: 0.6 }]}>
                <Text style={s.btnText}>{row ? 'Disconnect' : 'Connect'}</Text>
              </Pressable>
            </View>
            {row ? <>
              <Text style={s.sub}>Run on the computer where {face.name} runs. Tap a command to copy it.</Text>
              {(agent === 'claude' ? [row.claude] : [row.codexEnv, row.codex]).map((cmd) => (
                <Pressable key={cmd} onPress={() => copy(cmd)} style={({ pressed }) => [s.code, pressed && { opacity: 0.6 }]}>
                  <Text style={s.codeText} selectable>{cmd}</Text>
                </Pressable>
              ))}
              {agent === 'codex' && row.codexTimeout ? <>
                <Text style={s.sub}>So Codex can wait for a bot's answer, add this line under [mcp_servers.ghost-bots] in ~/.codex/config.toml.</Text>
                <Pressable onPress={() => copy(row.codexTimeout!)} style={({ pressed }) => [s.code, pressed && { opacity: 0.6 }]}>
                  <Text style={s.codeText} selectable>{row.codexTimeout}</Text>
                </Pressable>
              </> : null}
            </> : null}
          </View>
        )
      })}
      <Pressable onPress={() => void showBriefing()} style={({ pressed }) => [s.btn, s.wide, pressed && { opacity: 0.6 }]}>
        <Text style={s.btnText}>{open ? 'Hide bots briefing' : 'Show bots briefing'}</Text>
      </Pressable>
      {open ? (
        <View style={s.card}>
          {briefing ? <>
            <Pressable onPress={() => copy(briefing)}><Text style={s.link}>Copy briefing</Text></Pressable>
            <Markdown text={briefing} />
          </> : <ActivityIndicator color={colors.text3} />}
        </View>
      ) : null}
      {data?.tasks.length ? (
        <View style={s.card}>
          <Text style={s.title}>Recent tasks from agents</Text>
          {data.tasks.slice(0, 8).map((t) => (
            <Text key={t.id} style={s.sub}>{agentBot(t.agent ?? '')?.name ?? t.agent} → {t.bot}: {t.state}</Text>
          ))}
        </View>
      ) : null}
      {!!error && <Text style={s.error}>{error}</Text>}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  card: { backgroundColor: colors.group, borderRadius: 20, padding: 14, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { color: colors.text, fontSize: 15, fontWeight: '600' },
  sub: { color: colors.text3, fontSize: 13, lineHeight: 18 },
  btn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.bg },
  wide: { alignSelf: 'center' },
  btnText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  code: { backgroundColor: colors.bg, borderRadius: 10, padding: 8 },
  codeText: { color: colors.text2, fontSize: 12, fontFamily: 'Menlo' },
  link: { color: colors.text2, fontSize: 13, fontWeight: '600' },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
}))
