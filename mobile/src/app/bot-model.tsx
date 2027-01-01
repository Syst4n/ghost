/**
 * Choose a bot's model from the phone. Picking one saves it on the PC at once: in the bot's own config
 * for specialists (so routines and teammates use it too), and in the default bot's Bot Chat for the default bot.
 */
import { memo, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import type { ModelPolicy, ModelRef, ModelTier, RouteMode } from '@shared/types'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { Sheet } from '../components/SheetHeader'
import { Card, Label, Row } from '../components/Grouped'
import { Chips } from '../components/Chips'
import { Icon } from '../components/Icon'
import { useColors, themedStyles } from '../theme'
import { USUAL_BACKUP, backupLine, modelPrice, prettyModel } from '@shared/lib/models'
import { ThinkingSlider } from '../components/ThinkingSlider'
import { groupOpen, toggleGroup } from '@shared/lib/modelGroups'
import { seesPictures } from '@shared/lib/vision'
import { rememberModel } from '../lib/recentModels'
import { CapCard, useCaps } from '../components/CapCard'
import type { ModelProvider } from '@shared/types'

/** The hub names local engines "(this PC)"; on the phone that PC is yours, not this device (KHA-62). */
const phoneName = (name: string) => name.replace('(this PC)', '(on your PC)')

const MODES: { id: RouteMode; label: string; hint: string }[] = [
  { id: 'single', label: 'One model', hint: 'Every message uses the same model.' },
  { id: 'auto', label: 'Auto', hint: 'The fast model answers quick questions, the deep model hard ones.' },
  { id: 'fast', label: 'Fast', hint: 'Always the fast model.' },
  { id: 'deep', label: 'Deep', hint: 'Always the deep model.' },
]

/** A provider's name as the lists show it; the default bot's own llama.cpp model is "custom" in Hermes. */
function providerName(slug?: string): string {
  const p = useGroove.getState().models.find((m) => m.slug === slug)
  if (p) return phoneName(p.name)
  return slug === 'custom' || slug === 'llamacpp' ? 'This PC (llama.cpp)' : slug || 'Not set'
}

export default function BotModel() {
  const colors = useColors()
  const s = useStyles()
  const { profile } = useLocalSearchParams<{ profile: string }>()
  const bot = useGroove((s) => s.bots.find((b) => b.profile === profile))
  const providers = useGroove((s) => s.models)
  const setModels = useGroove((s) => s.setModels)
  const setThinking = useGroove((s) => s.setThinking)
  const setQuick = useGroove((s) => s.setQuick)
  const [loading, setLoading] = useState(!providers.length)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState('')
  const [slot, setSlot] = useState<'fast' | 'deep' | 'backup'>('fast')
  const [filter, setFilter] = useState('')
  const [, redraw] = useState(0)
  const [caps, setCaps] = useCaps()
  // The long model lists are drawn once the sheet has slid up, so it opens smoothly (Owner, 8 Dec 2026: switching
  // models felt slow and laggy); a spinner holds their place for that moment.
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => requestAnimationFrame(() => setSettled(true)), 320)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    useGroove.getState().loadModels().catch((e) => setError((e as Error).message)).finally(() => setLoading(false))
  }, [])

  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return providers.filter((p) => slot !== 'backup' || p.slug !== 'openai-codex')
      .map((p) => ({ ...p, models: p.models.filter((m) => !q || m.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)).slice(0, 200) }))
      .filter((p) => p.models.length)
  }, [providers, filter, slot])

  if (!bot) return <Sheet title="Model" />
  const current: ModelRef = { provider: bot.model?.provider, model: bot.model?.model }
  const policy: ModelPolicy = bot.models?.mode ? bot.models : { mode: 'single' }
  const fast = policy.fast ?? current
  const deep = policy.deep ?? current
  const routed = policy.mode !== 'single'
  const value = slot === 'backup' ? policy.backup ?? USUAL_BACKUP : routed && slot === 'deep' ? deep : fast
  const thinkingTiers: (ModelTier | undefined)[] = routed ? ['fast', 'deep'] : [undefined]
  const priceOf = (ref: ModelRef) => modelPrice(providers.find((p) => p.slug === ref.provider), ref.model)

  const apply = async (next: ModelPolicy, key: string) => {
    if (saving) return
    setSaving(key)
    setError('')
    try {
      await setModels(bot.profile, { backup: policy.backup, ...next })
      const picked = next.mode === 'deep' ? next.deep : next.fast
      if (picked) rememberModel(picked)
      haptic('success')
    } catch (e) {
      setError(`Model not changed: ${(e as Error).message}`)
    } finally {
      setSaving('')
    }
  }
  const pick = (ref: ModelRef) => {
    const key = `${ref.provider}/${ref.model}`
    if (slot === 'backup') return apply({ ...policy, fast, deep, backup: ref }, key)
    if (!routed) return apply({ mode: 'single', fast: ref, deep: ref }, key)
    return apply(slot === 'deep' ? { ...policy, fast, deep: ref } : { ...policy, fast: ref, deep }, key)
  }

  return (
    <Sheet title="Model" contentStyle={s.content}>
      {/* What the bot runs on now and how hard it thinks, first (Owner's reference picture, 1 Jan 2027). */}
      {thinkingTiers.map((tier) => (
        <ThinkingSlider key={tier ?? 'one'} bot={bot} tier={tier} model={tier === 'deep' ? deep : tier === 'fast' ? fast : current}
          onLevel={(next) => { setError(''); void setThinking(bot.profile, next, tier).catch((e) => setError('Thinking not changed: ' + (e as Error).message)) }} />
      ))}
      <View style={s.section}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Label>How it picks</Label>{MODES.some((m) => m.id === saving) && <ActivityIndicator size="small" />}</View>
        <Chips items={MODES} value={policy.mode} style={s.chips}
          onChange={(mode) => mode !== policy.mode && fast.model && void apply({ mode, fast, deep: mode === 'single' ? fast : deep }, mode)} />
        <Text style={s.hint}>
          {MODES.find((m) => m.id === policy.mode)?.hint}{' '}
          {bot.profile === 'default'
            ? 'For the main bot this changes its chat here only; Discord and Telegram keep their own model.'
            : 'Saved in the bot’s own settings, so its routines and teammates use it too.'}
        </Text>
      </View>
      <Card>
        <Row title="Faster answers" subtitle="Only for models that have it. Uses more of your plan." chevron={false}
          right={<Switch value={!!bot.quick} accessibilityLabel="Faster answers" onValueChange={(on) => void setQuick(bot.profile, on).catch((e) => setError('Faster answers not changed: ' + (e as Error).message))} />} />
      </Card>
      {/* Who answers while the ChatGPT plan is used up (Owner, 1 Jan 2027). */}
      <View style={s.section}>
        <Label>Backup model</Label>
        <Card>
          <Row title={backupLine(policy.backup)} subtitle="Answers while your ChatGPT plan is used up, and only then" chevron={false}
            left={<Icon name="arrow.triangle.2.circlepath" size={16} color={colors.text2} />} />
          <Row title="Choose another" onPress={() => { haptic('selection'); setSlot('backup') }} />
          {policy.backup ? <Row title="Use the usual one" chevron={false} onPress={() => void apply({ ...policy, fast, deep, backup: null }, 'backup')} /> : null}
          {policy.backup?.provider !== 'none' ? <Row title="No backup" chevron={false} onPress={() => void apply({ ...policy, fast, deep, backup: { provider: 'none', model: '' } }, 'backup')} /> : null}
        </Card>
      </View>
      {/* Dollar cap for pay-per-use models only (KHA-124). */}
      <View style={s.section}>
        <CapCard bot={bot} caps={caps} onCaps={setCaps} />
      </View>
      <View style={s.section}>
        <Label>Change a model</Label>
        {(
          <Chips items={[...(routed ? [{ id: 'fast' as const, label: `Fast · ${prettyModel(fast.model)}` }, { id: 'deep' as const, label: `Deep · ${prettyModel(deep.model)}` }] : [{ id: 'fast' as const, label: prettyModel(fast.model) }]), { id: 'backup' as const, label: `Backup · ${policy.backup?.provider === 'none' ? 'none' : prettyModel(policy.backup?.model || USUAL_BACKUP.model)}` }]}
            value={slot} onChange={setSlot} style={s.chips} />
        )}
      </View>
      <View style={s.search}>
        <Icon name="magnifyingglass" size={15} color={colors.text4} />
        <TextInput style={s.searchInput} value={filter} onChangeText={setFilter} placeholder="Find a model" placeholderTextColor={colors.text4}
          keyboardAppearance={colors.scheme} autoCapitalize="none" autoCorrect={false} clearButtonMode="while-editing" />
      </View>
      {(loading && !providers.length) || !settled ? <ActivityIndicator style={{ marginTop: 30 }} color={colors.text3} /> : null}
      {settled && groups.map((p) => {
        // Each provider folds (Owner, 25 Nov 2026: the OpenRouter and OpenAI lists were too long to go through).
        const shown = groupOpen(p.slug, { current: value.provider, searching: !!filter.trim(), onlyOne: groups.length === 1 })
        return (
        <View key={p.slug} style={s.group}>
          <Pressable style={s.groupHead} hitSlop={6} onPress={() => { haptic('selection'); toggleGroup(p.slug, shown); redraw((n) => n + 1) }}>
            <Icon name={shown ? 'chevron.down' : 'chevron.right'} size={13} color={colors.text3} />
            <Text style={s.groupName} numberOfLines={1}>{p.authenticated ? phoneName(p.name) : `${phoneName(p.name)} (not signed in)`}</Text>
            <Text style={s.groupCount}>{p.models.length}</Text>
          </Pressable>
          {shown ? <Card>
            {p.models.map((m) => {
              const key = `${p.slug}/${m}`
              return <ModelRow key={m} provider={p} model={m} on={value.provider === p.slug && value.model === m} saving={saving === key}
                onPick={(ref) => !saving && void pick(ref)} />
            })}
          </Card> : null}
        </View>
        )
      })}
      {!loading && !groups.length ? <Text style={s.hint}>No models found. Start Ollama on the PC, or sign in to a provider in Hermes.</Text> : null}
      {!!error && <Text style={s.error}>{error}</Text>}
    </Sheet>
  )
}

/** One model in a source's list. Kept still while others change, so picking one doesn't redraw every row. */
const ModelRow = memo(function ModelRow({ provider, model, on, saving, onPick }: {
  provider: ModelProvider; model: string; on: boolean; saving: boolean; onPick: (ref: ModelRef) => void
}) {
  const colors = useColors()
  return (
    <Row title={prettyModel(model)} subtitle={[modelPrice(provider, model), seesPictures(provider.slug, model, provider.vision) && 'Sees pictures'].filter(Boolean).join(' · ') || undefined}
      chevron={false} onPress={() => !on && onPick({ provider: provider.slug, model })}
      right={saving ? <ActivityIndicator size="small" color={colors.text3} /> : on ? <Icon name="checkmark" size={15} color={colors.text} /> : null} />
  )
}, (a, b) => a.on === b.on && a.saving === b.saving && a.model === b.model && a.provider === b.provider)

const useStyles = themedStyles(colors => StyleSheet.create({
  // Sections spaced evenly: a label, its control, a quiet hint, then 22 pt to the next section.
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 22 },
  section: { gap: 8 },
  group: { gap: 6 },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingVertical: 6 },
  groupName: { flex: 1, color: colors.text2, fontSize: 15, fontWeight: '600' },
  groupCount: { color: colors.text4, fontSize: 13 },
  chips: { marginHorizontal: -16 },
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, borderRadius: 22, backgroundColor: colors.group, paddingHorizontal: 14, marginTop: -14 },
  searchInput: { flex: 1, color: colors.text, fontSize: 16 },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center', marginTop: 10 },
}))
