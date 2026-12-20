/** Settings → Models and API Keys on the iPhone: sign in to ChatGPT, Gemini (and Claude when the PC offers it) once,
 *  and every bot can pick that plan's models. Hermes runs the sign-in on the PC; this shows its link, device code and
 *  a field for the code or address the provider hands back. Twin of app/src/components/Subscriptions.tsx. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { PLANS_PATH, anyBusy, askPlaceholder, keysToShow, planBusy, planButton, planShort, planStatus, type Plan, type PlansInfo } from '@shared/lib/plans'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { Card, Label, Row } from './Grouped'
import { ProviderKey } from './ProviderKey'
import { font, useColors, themedStyles } from '../theme'

const BUTTON = { signin: 'Sign in', signout: 'Sign out', cancel: 'Cancel' } as const
const PATH = { signin: 'signin', signout: 'signout', cancel: 'cancel' } as const

function PlanRow({ p, act, last }: { p: Plan; act: (path: string, body: Record<string, string>) => Promise<void>; last: boolean }) {
  const colors = useColors()
  const s = useStyles()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const button = planButton(p)
  const busy = planBusy(p)
  const short = planShort(p)
  const sign = p.signin
  const [pressed, setPressed] = useState(false)
  const press = async () => {
    if (!button) return
    haptic('selection')
    setPressed(true)
    await act(PATH[button], { provider: p.id })
    setPressed(false)
  }
  const send = async () => {
    if (!text.trim()) return
    setSending(true)
    await act('answer', { provider: p.id, text: text.trim() })
    setText('')
    setSending(false)
  }
  return (
    <View style={!last && s.sep}>
      <Row title={`${p.name} · ${p.plan}`} subtitle={short.text} chevron={false}
        right={pressed || sending ? <ActivityIndicator size="small" color={colors.text3} />
          : button ? <Pressable onPress={() => void press()} hitSlop={8}>
            <Text style={button === 'signout' || button === 'cancel' ? s.quiet : s.action}>{BUTTON[button]}</Text></Pressable> : null} />
      {short.more ? <Text style={s.hint}>{planStatus(p)}</Text> : null}
      {busy && sign?.action === 'add' && (sign.url || sign.code) ? (
        <View style={s.steps}>
          {sign.url ? (
            // Safari, not an in-app page: for Gemini the address it ends on has to be copied from its address bar
            <Pressable style={({ pressed: on }) => [s.pill, on && s.pressedPill]} onPress={() => { haptic('selection'); void Linking.openURL(sign.url) }}>
              <Text style={s.pillText}>Open the sign-in page</Text>
            </Pressable>
          ) : null}
          {sign.code ? (
            <Pressable style={({ pressed: on }) => [s.code, on && s.pressedPill]}
              onPress={() => void Clipboard.setStringAsync(sign.code).then(() => haptic('success'))}>
              <Text style={s.codeText} selectable>{sign.code}</Text>
              <Text style={s.copy}>Copy</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {busy && sign?.ask ? (
        <View style={s.box}>
          <TextInput style={s.input} value={text} onChangeText={setText} secureTextEntry autoCapitalize="none" autoCorrect={false}
            textContentType="none" keyboardAppearance={colors.scheme} placeholder={askPlaceholder(p)} placeholderTextColor={colors.text4}
            returnKeyType="done" onSubmitEditing={() => void send()} />
          <Pressable style={({ pressed: on }) => [s.save, (!text.trim() || sending) && s.disabled, on && s.pressedPill]}
            disabled={!text.trim() || sending} onPress={() => void send()}>
            <Text style={s.saveText}>Continue</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  )
}

/** The plans, then the Claude, Gemini and OpenRouter keys. */
export function Subscriptions() {
  const s = useStyles()
  const [info, setInfo] = useState<PlansInfo | null>(null)
  const [error, setError] = useState('')
  const load = (fresh = false) => hub.rest<PlansInfo>(`${PLANS_PATH}${fresh ? '?fresh=1' : ''}`)
    .then((r) => { setInfo(r); setError('') }).catch((e) => setError((e as Error).message))
  useEffect(() => { void load(true) }, [])
  const busy = anyBusy(info)
  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => void load(), 2000)
    return () => clearInterval(t)
  }, [busy])
  const act = async (path: string, body: Record<string, string>) => {
    setError('')
    try {
      const r = await hub.rest<PlansInfo>(`${PLANS_PATH}/${path}`, body)
      setInfo(r)
      if (path === 'answer' && r.plans.some((p) => p.id === body.provider && p.signedIn)) haptic('success')
    } catch (e) {
      setError((e as Error).message)
      void load()
    }
  }
  const plans = info?.plans ?? []
  return (
    <>
      <Label>Subscriptions</Label>
      <Card>
        {plans.map((p, i) => <PlanRow key={p.id} p={p} act={act} last={i === plans.length - 1} />)}
        {!info ? <Row title={error ? 'Couldn’t check' : 'Checking…'} subtitle={error || undefined} chevron={false} /> : null}
      </Card>
      <Text style={s.note}>{info && error ? error : 'Sign in here once, never in a chat. Every bot can then use that plan’s models at no extra cost. Without a plan, use an API key below.'}</Text>
      {hub.demo ? null : keysToShow(info).map((slug) => <ProviderKey key={slug} slug={slug} />)}
    </>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  hint: { color: colors.text3, fontFamily: font.text, fontSize: 13.5, lineHeight: 18, paddingHorizontal: 16, paddingBottom: 10, marginTop: -4 },
  sep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.groupLine },
  action: { color: colors.text, fontFamily: font.semibold, fontSize: 15, fontWeight: '600' },
  quiet: { color: colors.text3, fontFamily: font.text, fontSize: 15 },
  steps: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 12, paddingBottom: 12 },
  pill: { height: 40, paddingHorizontal: 16, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.text },
  pillText: { color: colors.onPrimary, fontFamily: font.semibold, fontSize: 15, fontWeight: '600' },
  pressedPill: { opacity: 0.7 },
  code: { height: 40, paddingHorizontal: 14, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface },
  codeText: { color: colors.text, fontFamily: font.semibold, fontSize: 17, letterSpacing: 1.5 },
  copy: { color: colors.text3, fontFamily: font.text, fontSize: 14 },
  box: { flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingBottom: 12 },
  input: { flex: 1, paddingHorizontal: 14, height: 44, borderRadius: 14, backgroundColor: colors.surface, color: colors.text, fontFamily: font.text, fontSize: 16 },
  save: { height: 44, paddingHorizontal: 18, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.text },
  saveText: { color: colors.onPrimary, fontFamily: font.semibold, fontSize: 16, fontWeight: '600' },
  disabled: { opacity: 0.4 },
  note: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 16, marginTop: 6 },
}))
