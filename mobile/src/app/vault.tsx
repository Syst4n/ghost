/** Settings > Vault on the iPhone: the same vault as the PC (logins, cards, contact info for every bot).
 *  Hermes keeps the values encrypted on the PC. The phone can add, re-hint and remove items and never gets a
 *  password, card number or security code back. */
import { useEffect, useMemo, useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, View } from 'react-native'
import { Image } from 'expo-image'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { useGroove } from '../lib/store'
import { Sheet, SheetAction } from '../components/SheetHeader'
import { PressScale } from '../components/Motion'
import { Icon } from '../components/Icon'
import { Card, Label } from '../components/Grouped'
import { useColors, themedStyles } from '../theme'
import { VAULT_FIELDS, VAULT_KINDS, formatExpiry, groupCard, vaultBody, vaultBotsText, vaultDetail, type VaultItem, type VaultKind, type VaultView } from '@shared/lib/vault'

const ICONS = { login: 'key', card: 'creditcard', contact: 'person.crop.circle' } as const
type VaultFilter = 'all' | 'login' | 'card' | 'more'
const FILTERS: { id: VaultFilter; label: string; kinds: VaultKind[] }[] = [
  { id: 'all', label: 'All', kinds: ['login', 'card', 'contact'] },
  { id: 'login', label: 'Logins', kinds: ['login'] },
  { id: 'card', label: 'Payments', kinds: ['card'] },
  { id: 'more', label: 'More', kinds: ['contact'] },
]
const faviconUrl = (origin: string) => hub.media(`/api/site-icon?origin=${encodeURIComponent(/^https?:\/\//i.test(origin) ? origin : `https://${origin}`)}`)

export default function Vault() {
  const colors = useColors()
  const s = useStyles()
  const bots = useGroove((s) => s.bots)
  const [view, setViewRaw] = useState<VaultView | null>(null)
  const setView = (v: VaultView) => setViewRaw({ ...v, items: v?.items ?? [], unreachable: v?.unreachable ?? [], bots: v?.bots ?? [] })
  const [error, setError] = useState('')
  const [adding, setAdding] = useState<VaultKind | null>(null)
  const [initial, setInitial] = useState<Record<string, string> | undefined>(undefined)
  const [filter, setFilter] = useState<VaultFilter>('all')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState('')
  const params = useLocalSearchParams<{ add?: string; origin?: string }>()
  const nameOf = (p: string) => bots.find((b) => b.profile === p)?.name ?? (p === 'default' ? 'Assistant' : p)
  useEffect(() => {
    hub.rest<VaultView>('/api/vault').then(setView).catch((e) => setError((e as Error).message))
  }, [])
  // Opened from the save-login card: jump straight to a new login with the site filled in.
  useEffect(() => {
    if (params.add === 'login' || params.add === 'card' || params.add === 'contact') {
      setAdding(params.add)
      setInitial(params.origin ? { origin: String(params.origin) } : undefined)
    }
  }, [params.add, params.origin])

  const counts = useMemo(() => {
    const c = { all: 0, login: 0, card: 0, more: 0 } as Record<VaultFilter, number>
    for (const it of view?.items ?? []) { c.all++; if (it.kind === 'login') c.login++; else if (it.kind === 'card') c.card++; else c.more++ }
    return c
  }, [view])
  const shown = useMemo(() => {
    const kinds = FILTERS.find((f) => f.id === filter)!.kinds
    const q = query.trim().toLowerCase()
    return (view?.items ?? []).filter((it) => kinds.includes(it.kind) &&
      (!q || [it.label, it.origin, it.username, it.email].some((v) => v?.toLowerCase().includes(q))))
  }, [view, filter, query])

  const remove = (item: VaultItem) => {
    Alert.alert(`Remove ${item.label}?`, "Every bot loses it. You can add it again later.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => {
        hub.rest<VaultView>('/api/vault/item/delete', { key: item.key })
          .then((v) => { haptic('success'); setView(v) }).catch((e) => setError((e as Error).message))
      } },
    ])
  }
  const saveHint = (item: VaultItem, hint: string) => {
    if (hint.trim() === item.hint) return
    hub.rest<VaultView>('/api/vault/item', { key: item.key, hint }).then(setView).catch((e) => setError((e as Error).message))
  }
  const newItem = () => Alert.alert('New vault item', undefined, [
    ...VAULT_KINDS.map((k) => ({ text: k.label, onPress: () => { haptic('selection'); setAdding(k.kind) } })),
    { text: 'Cancel', style: 'cancel' as const },
  ])
  const sub = (it: VaultItem) => it.username || it.email || (it.last4 ? `${it.brand ? it.brand + ' ' : ''}•••• ${it.last4}` : it.city) || it.origin

  if (adding && view) {
    return <AddItem kind={adding} initial={initial} allBots={view.bots} nameOf={nameOf}
      onCancel={() => { setAdding(null); setInitial(undefined) }}
      onSaved={(v) => { setView(v); setAdding(null); setInitial(undefined) }} />
  }
  const saveLimit = (cur: 'AED' | 'USD', raw: string) => {
    const value = Number(raw)
    if (!view?.autoPay || raw.trim() === '' || !Number.isFinite(value) || value === view.autoPay[cur]) return
    hub.rest<{ autoPay: { AED: number; USD: number } }>('/api/vault/autopay', { [cur]: value })
      .then((r) => setView({ ...view, autoPay: r.autoPay })).catch((e) => setError((e as Error).message))
  }
  return (
    <Sheet title="Vault" contentStyle={s.content}>
      <View style={s.filters}>
        {FILTERS.map((f) => (
          <PressScale key={f.id} onPress={() => { haptic('selection'); setFilter(f.id) }}
            style={[s.pill, filter === f.id && s.pillOn]} accessibilityRole="button" accessibilityLabel={`${f.label}, ${counts[f.id]}`}>
            <Text style={[s.pillText, filter === f.id && s.pillTextOn]}>{f.label} {counts[f.id]}</Text>
          </PressScale>
        ))}
      </View>
      <View style={s.tools}>
        <View style={s.search}>
          <Icon name="magnifyingglass" size={15} color={colors.text4} />
          <TextInput style={s.searchInput} value={query} onChangeText={setQuery} placeholder="Search Vault" placeholderTextColor={colors.text4}
            keyboardAppearance={colors.scheme} autoCapitalize="none" autoCorrect={false} />
        </View>
        <PressScale onPress={newItem} disabled={!view} style={s.newBtn} accessibilityRole="button" accessibilityLabel="New item">
          <Icon name="plus" size={15} color={colors.onPrimary} />
          <Text style={s.newText}>New item</Text>
        </PressScale>
      </View>
      {!view && !error ? <ActivityIndicator color={colors.text3} style={{ marginTop: 20 }} /> : null}
      {view?.autoPay ? (
        <View style={s.autopay}>
          <Text style={s.autopayText}>Bots pay without asking up to</Text>
          <View style={s.autopayRow}>
            {(['AED', 'USD'] as const).map((cur) => (
              <View key={cur} style={s.autopayField}>
                <Text style={s.autopayCur}>{cur}</Text>
                <TextInput key={`${cur}-${view.autoPay![cur]}`} style={s.autopayInput} defaultValue={String(view.autoPay![cur])}
                  keyboardType="decimal-pad" keyboardAppearance={colors.scheme} accessibilityLabel={`Pay without asking up to, in ${cur}`}
                  onEndEditing={(e) => saveLimit(cur, e.nativeEvent.text)} />
              </View>
            ))}
          </View>
          <Text style={s.hint}>Above that, or any other currency, you get an Allow card. 0 means always ask.</Text>
        </View>
      ) : null}
      {view?.unreachable?.length ? <Text style={s.warn}>Couldn't reach {view.unreachable.map((u) => nameOf(u.profile)).join(', ')}. Their items may be missing.</Text> : null}
      {view && !shown.length ? (
        <View style={s.empty}>
          <Icon name="lock" size={18} color={colors.text4} />
          <Text style={s.emptyText}>{counts.all ? 'Nothing here for this filter.' : 'Nothing saved yet. Add a login so bots can sign in for you, or a card for purchases you approve.'}</Text>
        </View>
      ) : null}
      {shown.length ? (
        <Card>
          {shown.map((item) => {
            const expanded = open === item.key
            return (
              <View key={item.key}>
                <PressScale onPress={() => { haptic('selection'); setOpen(expanded ? '' : item.key) }} style={s.row} accessibilityRole="button" accessibilityLabel={item.label}>
                  <View style={s.ico}>
                    {item.kind === 'login' && item.origin
                      ? <Image source={{ uri: faviconUrl(item.origin) }} style={s.favicon} contentFit="contain" transition={120} />
                      : <Icon name={ICONS[item.kind] ?? 'lock'} size={16} color={colors.text2} />}
                  </View>
                  <View style={s.rowText}>
                    <Text style={s.rowName} numberOfLines={1}>{item.label}</Text>
                    <Text style={s.rowSub} numberOfLines={1}>{sub(item)}</Text>
                  </View>
                  <Icon name={expanded ? 'chevron.down' : 'chevron.right'} size={14} color={colors.text4} />
                </PressScale>
                {expanded ? (
                  <View style={s.detail}>
                    <Text style={s.itemSub}>{[vaultDetail(item), vaultBotsText(item, view!.bots, nameOf)].filter(Boolean).join(' · ')}</Text>
                    <TextInput style={s.hintField} defaultValue={item.hint} placeholder="Hint for bots" placeholderTextColor={colors.text4}
                      keyboardAppearance={colors.scheme} maxLength={200} returnKeyType="done" onEndEditing={(e) => saveHint(item, e.nativeEvent.text)} />
                    <PressScale onPress={() => remove(item)} style={s.removeBtn} accessibilityRole="button" accessibilityLabel={`Remove ${item.label}`}>
                      <Icon name="trash" size={14} color={colors.danger} />
                      <Text style={s.removeText}>Remove</Text>
                    </PressScale>
                  </View>
                ) : null}
              </View>
            )
          })}
        </Card>
      ) : null}
      {!!error && <Text style={s.error}>{error}</Text>}
    </Sheet>
  )
}

function AddItem({ kind, allBots, nameOf, onCancel, onSaved, initial }: {
  kind: VaultKind; allBots: string[]; nameOf: (p: string) => string; onCancel: () => void; onSaved: (v: VaultView) => void
  initial?: Record<string, string>
}) {
  const colors = useColors()
  const s = useStyles()
  const [values, setValues] = useState<Record<string, string>>(initial ?? {})
  const [label, setLabel] = useState('')
  const [hint, setHint] = useState('')
  const [chosen, setChosen] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const meta = VAULT_KINDS.find((k) => k.kind === kind)!
  const fields = VAULT_FIELDS[kind]
  const ready = fields.every((f) => f.optional || values[f.name]?.trim()) && (chosen === null || chosen.length > 0)
  const change = (name: string, value: string) =>
    setValues((v) => ({ ...v, [name]: name === 'card_number' ? groupCard(value) : name === 'expiry' ? formatExpiry(value) : value }))
  const toggle = (p: string) => setChosen((c) => {
    const now = c ?? []
    const next = now.includes(p) ? now.filter((x) => x !== p) : [...now, p]
    return next.length === allBots.length ? null : next
  })
  const save = async () => {
    if (!ready || busy) return
    setBusy(true)
    setError('')
    try {
      const v = await hub.rest<VaultView>('/api/vault', vaultBody(kind, values, label, hint, chosen))
      setValues({})
      haptic('success')
      onSaved(v)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const field = (name: string, title: string, value: string, set: (v: string) => void, extra: Partial<React.ComponentProps<typeof TextInput>> = {}) => (
    <View key={name} style={s.formRow}>
      <Text style={s.formLabel}>{title}</Text>
      <TextInput style={s.input} value={value} onChangeText={set} keyboardAppearance={colors.scheme} placeholderTextColor={colors.text4}
        autoCorrect={false} autoCapitalize="none" spellCheck={false} {...extra} />
    </View>
  )
  return (
    <Sheet title={`New ${meta.label.toLowerCase()}`} onClose={onCancel} contentStyle={s.content}
      right={<SheetAction label="Save" onPress={() => void save()} busy={busy} disabled={!ready} />}>
      <Text style={s.hint}>{meta.detail}</Text>
      <Card>
        {field('label', 'Name', label, setLabel, { placeholder: kind === 'login' ? 'Amazon' : kind === 'card' ? 'Main Visa' : 'Home', autoCapitalize: 'words', maxLength: 80 })}
        {fields.map((f) => field(f.name, f.optional ? `${f.label} (optional)` : f.label, values[f.name] ?? '', (v) => change(f.name, v), {
          placeholder: f.placeholder, secureTextEntry: f.type === 'password',
          keyboardType: f.inputMode === 'numeric' ? 'number-pad' : f.inputMode === 'url' ? 'url' : 'default',
          textContentType: f.name === 'password' ? 'password' : f.name === 'username' ? 'username' : 'none',
          autoCapitalize: kind === 'contact' || f.name === 'cardholder_name' ? 'words' : 'none',
        }))}
      </Card>
      <Label>Hint for bots</Label>
      <TextInput style={s.hintBox} value={hint} onChangeText={setHint} maxLength={200} keyboardAppearance={colors.scheme} placeholderTextColor={colors.text4}
        placeholder={kind === 'card' ? 'Use for work purchases' : kind === 'login' ? 'My personal account' : 'Deliveries go here'} />
      <Label>Bots that can use it</Label>
      <View style={s.chips}>
        <PressScale style={[s.chip, chosen === null && s.chipOn]} onPress={() => { haptic('selection'); setChosen(null) }} accessibilityRole="button" accessibilityState={{ selected: chosen === null }}>
          <Text style={[s.chipText, chosen === null && s.chipTextOn]}>All bots</Text>
        </PressScale>
        {allBots.map((p) => {
          const on = chosen !== null && chosen.includes(p)
          return (
            <PressScale key={p} style={[s.chip, on && s.chipOn]} onPress={() => { haptic('selection'); toggle(p) }} accessibilityRole="button" accessibilityState={{ selected: on }}>
              <Text style={[s.chipText, on && s.chipTextOn]}>{nameOf(p)}</Text>
            </PressScale>
          )
        })}
      </View>
      {!!error && <Text style={s.error}>{error}</Text>}
      <PressScale onPress={onCancel} style={s.cancel} accessibilityRole="button" accessibilityLabel="Cancel">
        <Text style={s.cancelText}>Cancel</Text>
      </PressScale>
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 12 },
  hint: { color: colors.text4, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: { height: 32, paddingHorizontal: 12, borderRadius: 16, backgroundColor: colors.group, justifyContent: 'center' },
  pillOn: { backgroundColor: colors.text },
  pillText: { color: colors.text2, fontSize: 14 },
  pillTextOn: { color: colors.onPrimary, fontWeight: '600' },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, height: 38, paddingHorizontal: 12, borderRadius: 19, backgroundColor: colors.group },
  searchInput: { flex: 1, color: colors.text, fontSize: 15, paddingVertical: 0 },
  newBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingHorizontal: 14, borderRadius: 19, backgroundColor: colors.text },
  newText: { color: colors.onPrimary, fontSize: 15, fontWeight: '600' },
  warn: { color: colors.warn, fontSize: 13, marginHorizontal: 4 },
  autopay: { gap: 8, padding: 14, borderRadius: 22, backgroundColor: colors.group },
  autopayText: { color: colors.text2, fontSize: 15 },
  autopayRow: { flexDirection: 'row', gap: 10 },
  autopayField: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: 40, paddingHorizontal: 12, borderRadius: 12, backgroundColor: colors.control },
  autopayCur: { color: colors.text3, fontSize: 14, fontWeight: '600' },
  autopayInput: { flex: 1, color: colors.text, fontSize: 16, paddingVertical: 0 },
  empty: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 22, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.groupLine },
  emptyText: { flex: 1, color: colors.text3, fontSize: 14, lineHeight: 19 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, paddingHorizontal: 14 },
  ico: { width: 34, height: 34, borderRadius: 9, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  favicon: { width: 20, height: 20, borderRadius: 4 },
  rowText: { flex: 1, minWidth: 0 },
  rowName: { color: colors.text, fontSize: 16, fontWeight: '600' },
  rowSub: { color: colors.text3, fontSize: 13, marginTop: 1 },
  itemSub: { color: colors.text3, fontSize: 13, lineHeight: 18 },
  detail: { gap: 8, paddingLeft: 60, paddingRight: 14, paddingBottom: 12 },
  hintField: { height: 34, borderRadius: 10, borderWidth: 1, borderColor: colors.groupLine, paddingHorizontal: 10, color: colors.text, fontSize: 14 },
  removeBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', height: 32, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: colors.danger },
  removeText: { color: colors.danger, fontSize: 14, fontWeight: '500' },
  formRow: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 },
  formLabel: { color: colors.text3, fontSize: 13 },
  input: { color: colors.text, fontSize: 17, paddingVertical: 8, minHeight: 40 },
  hintBox: { backgroundColor: colors.group, borderRadius: 22, paddingHorizontal: 16, height: 52, color: colors.text, fontSize: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 14, height: 36, borderRadius: 18, backgroundColor: colors.group, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.text },
  chipText: { color: colors.text, fontSize: 15, fontWeight: '500' },
  chipTextOn: { color: colors.onPrimary },
  save: { height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: colors.text, justifyContent: 'center' },
  saveOff: { opacity: 0.4 },
  saveText: { color: colors.onPrimary, fontSize: 16, fontWeight: '600' },
  cancel: { alignSelf: 'center', paddingHorizontal: 20, height: 44, justifyContent: 'center' },
  cancelText: { color: colors.text3, fontSize: 16 },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
}))
