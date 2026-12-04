/** A model provider's API key (OpenRouter), typed here and never in a chat: the PC hands it to every bot's
 *  Hermes and never shows it again. Twin of ProviderKey in the PC's Settings → Model sources. */
import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { keySavedText, keyStatusText, type ProviderKeyInfo, type ProviderKeySaved } from '@shared/lib/providerKey'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { Card, Label, Row } from './Grouped'
import { font, useColors, themedStyles } from '../theme'

export function ProviderKey({ slug = 'openrouter' }: { slug?: string }) {
  const colors = useColors()
  const s = useStyles()
  const [info, setInfo] = useState<ProviderKeyInfo | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const load = () => hub.rest<ProviderKeyInfo>(`/api/providers/key?slug=${slug}`).then(setInfo).catch(() => setInfo(null))
  useEffect(() => { if (!hub.demo) void load() }, [slug])
  if (hub.demo) return null
  const name = info?.name ?? 'OpenRouter'
  const save = async (drop: boolean) => {
    setBusy(true)
    setNote('')
    try {
      const r = await hub.rest<ProviderKeySaved>('/api/providers/key/save', drop ? { slug, remove: true } : { slug, key: key.trim() })
      haptic('success')
      setNote(keySavedText(name, r, drop))
      await load()
    } catch (e) {
      setNote((e as Error).message)
    } finally {
      setKey('')
      setBusy(false)
    }
  }
  return (
    <>
      <Label>{`${name} key`}</Label>
      <Card>
        <Row title={info?.saved ? 'Key saved' : 'No key yet'} subtitle={keyStatusText(info)} chevron={false}
          right={busy ? <ActivityIndicator size="small" color={colors.text3} />
            : info?.saved ? <Pressable onPress={() => void save(true)} hitSlop={8}><Text style={s.remove}>Remove</Text></Pressable> : null} />
        <View style={s.box}>
          <TextInput style={s.input} value={key} onChangeText={setKey} secureTextEntry autoCapitalize="none" autoCorrect={false}
            textContentType="none" keyboardAppearance={colors.scheme} placeholder={info?.saved ? 'Paste a new key to replace it' : 'Paste your key'}
            placeholderTextColor={colors.text4} returnKeyType="done" onSubmitEditing={() => { if (key.trim()) void save(false) }} />
          <Pressable style={({ pressed }) => [s.save, (!key.trim() || busy) && s.disabled, pressed && s.pressed]} disabled={!key.trim() || busy} onPress={() => void save(false)}>
            <Text style={s.saveText}>Save</Text>
          </Pressable>
        </View>
      </Card>
      <Text style={s.note}>{note || `Paste the key here, never in a chat. Set a credit limit on the key on the ${name} website first.`}</Text>
    </>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  box: { flexDirection: 'row', gap: 10, padding: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.groupLine },
  input: { flex: 1, paddingHorizontal: 14, height: 44, borderRadius: 14, backgroundColor: colors.surface, color: colors.text, fontFamily: font.text, fontSize: 16 },
  save: { height: 44, paddingHorizontal: 18, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.text },
  saveText: { color: colors.onPrimary, fontFamily: font.semibold, fontSize: 16, fontWeight: '600' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
  remove: { color: colors.danger, fontFamily: font.text, fontSize: 15 },
  note: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 16, marginTop: 6 },
}))
