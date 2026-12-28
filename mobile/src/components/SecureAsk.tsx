/** A bot needs a code, a login or a password (same card as the PC). What you type goes straight to Hermes on the
 *  PC, never into the chat or a model. */
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { create } from 'zustand'
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native'
import { CODE_DONE, CODE_SKIPPED, connectorName, LOGIN_DONE, loginMissing, loginResult, LOGIN_SKIPPED, PAY_DENIED, payAllowed, secureReady, secureValue, signInState, upsertSignIn, answerVaultRequest, type SecureAsk, type SignInCard, type SignInState } from '@shared/lib/secure'
import { formatExpiry, groupCard, previewCard, VAULT_FIELDS } from '@shared/lib/vault'
import { CardFace } from './CardFace'
import { hub } from '../lib/hub'
import { router } from 'expo-router'
import { Image } from 'expo-image'
import { TAKEOVER_DONE, TAKEOVER_SKIP, takeoverPreviewPath } from '@shared/lib/takeover'
import { openLink } from './Links'
import { answerCard } from '../lib/cardAnswer'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { Icon } from './Icon'
import { font, useColors, themedStyles } from '../theme'

const DONE: Record<SecureAsk['status'], string> = { open: '', sent: 'Sent to the bot', skipped: 'Skipped', withdrawn: 'No longer needed' }

function Card({ ask }: { ask: SecureAsk }) {
  const colors = useColors()
  const s = useStyles()
  const answer = useGroove((s) => s.answerAsk)
  const [values, setValues] = useState<Record<string, string>>({})
  const open = ask.status === 'open'
  const ready = secureReady(ask, values)
  const submit = () => {
    if (!ready) return
    haptic('success')
    answer(ask.id, secureValue(ask, values))
    setValues({})
  }
  return (
    <View style={[s.card, !open && s.done]}>
      <View style={s.head}>
        <View style={s.icon}><Icon name={ask.method.startsWith('vault.save') ? 'key' : 'lock'} size={15} color={colors.text} /></View>
        <View style={s.titles}>
          <Text style={s.title}>{ask.title}</Text>
          <Text style={s.detail}>{open ? ask.detail : DONE[ask.status]}</Text>
        </View>
      </View>
      {open && ask.fields.map((f, i) => (
        <View key={f.name} style={s.field}>
          <Text style={s.label}>{f.label}</Text>
          <TextInput style={s.input} value={values[f.name] ?? ''} onChangeText={(v) => setValues((x) => ({ ...x, [f.name]: v }))}
            secureTextEntry={f.secret} keyboardType={f.numeric ? 'number-pad' : 'default'} placeholder={f.placeholder} placeholderTextColor={colors.text4}
            textContentType={f.numeric ? 'oneTimeCode' : f.name === 'password' || f.secret ? 'password' : f.name === 'identifier' ? 'username' : 'none'}
            autoComplete={f.numeric ? 'sms-otp' : 'off'} autoCapitalize="none" autoCorrect={false} spellCheck={false}
            keyboardAppearance={colors.scheme} autoFocus={i === 0} returnKeyType="done" onSubmitEditing={submit} />
        </View>
      ))}
      {open && (
        <View style={s.actions}>
          <Pressable onPress={() => { haptic('selection'); answer(ask.id, null) }} style={({ pressed }) => [s.btn, pressed && s.pressed]} accessibilityRole="button">
            <Text style={s.btnText}>Skip</Text>
          </Pressable>
          <Pressable disabled={!ready} onPress={submit} style={({ pressed }) => [s.btn, s.primary, !ready && s.off, pressed && s.pressed]} accessibilityRole="button">
            <Text style={[s.btnText, s.primaryText]}>{ask.submit}</Text>
          </Pressable>
        </View>
      )}
    </View>
  )
}

/** A bot wants you to do a step in its browser yourself (a password, a 2-step code, "I'm not a robot").
 *  Laid out like Grok's "Action needed" card: a live still of the bot's page, then Skip / I'm done / Take over. */
function TakeoverCard({ card }: { card: SignInCard }) {
  const colors = useColors()
  const s = useStyles()
  const bot = useGroove((st) => st.bots.find((b) => b.profile === card.profile))
  const name = bot?.name ?? 'The bot'
  const desktop = card.mode === 'desktop'
  const [shot, setShot] = useState('')
  const [shown, setShown] = useState(false)
  // A fresh still every 5 s for 2 minutes while the card waits (one small picture, not a stream).
  useEffect(() => {
    if (desktop || card.done || hub.demo) return
    let n = 0
    const load = () => setShot(`${hub.media(takeoverPreviewPath(card.profile))}&t=${Date.now()}`)
    load()
    const timer = setInterval(() => { if (++n >= 24) clearInterval(timer); else load() }, 5000)
    return () => clearInterval(timer)
  }, [card.done, card.profile, desktop])
  const open = () => { haptic('selection'); router.push({ pathname: '/takeover', params: { profile: card.profile, card: card.id, mode: card.mode ?? 'browser', ...(card.chat ? { chat: card.chat } : {}), ...(card.site ? { site: card.site } : {}) } }) }
  const answer = (how: 'done' | 'skipped') => {
    haptic(how === 'done' ? 'success' : 'selection')
    useGroove.setState((st) => ({ signins: st.signins.map((c) => (c.id === card.id ? { ...c, done: how } : c)) }))
    void hub.rest('/api/signins/done', { id: card.id, how }).catch(() => {})
    void hub.rest('/api/takeover/release', { profile: card.profile }).catch(() => {})
    void answerCard(card, how === 'done' ? TAKEOVER_DONE : TAKEOVER_SKIP)
  }
  if (card.done) {
    return (
      <View style={[s.card, s.done]}>
        <View style={s.compHead}><Icon name="desktopcomputer" size={13} color={colors.text3} /><Text style={s.compLabel}>Computer</Text></View>
        <Text style={s.detail}>{card.done === 'skipped' ? `Skipped. ${name} carries on without it.` : `Done. ${name} carries on.`}</Text>
      </View>
    )
  }
  return (
    <View style={s.card}>
      <View style={s.compHead}><Icon name="desktopcomputer" size={13} color={colors.text3} /><Text style={s.compLabel}>Computer</Text></View>
      <View style={s.titles}>
        <Text style={s.title}>{desktop ? 'Whole PC' : 'Action needed'}</Text>
        <Text style={s.detail}>{card.reason || (desktop ? 'Take control of your PC.' : `${name} needs you for a step in its browser.`)}</Text>
      </View>
      {!desktop && <Pressable onPress={open} style={s.preview} accessibilityRole="button" accessibilityLabel={`Open ${name}'s browser`}>
        {shot ? <Image source={{ uri: shot }} style={[StyleSheet.absoluteFill, !shown && { opacity: 0 }]} contentFit="contain"
          transition={0} cachePolicy="none" onLoad={() => setShown(true)} onError={() => setShown(false)} /> : null}
        {!shown && <Text style={s.previewText}>{name}'s browser</Text>}
      </Pressable>}
      <View style={s.actions}>
        <Pressable onPress={() => answer('skipped')} style={({ pressed }) => [s.btn, s.ghost, pressed && s.pressed]} accessibilityRole="button">
          <Text style={s.btnText}>Skip</Text>
        </Pressable>
        <Pressable onPress={() => answer('done')} style={({ pressed }) => [s.btn, pressed && s.pressed]} accessibilityRole="button">
          <Text style={s.btnText}>I'm done</Text>
        </Pressable>
        <Pressable onPress={open} style={({ pressed }) => [s.btn, s.primary, pressed && s.pressed]} accessibilityRole="button">
          <Text style={[s.btnText, s.primaryText]}>Take over</Text>
        </Pressable>
      </View>
      {!desktop && <View style={s.shield}>
        <Icon name="checkmark.shield" size={14} color={colors.text4} />
        <Text style={s.shieldText}>If you sign in, you do it in the browser on {name}'s computer, and the session stays signed in there. Your provider may email you a sign-in alert for a new device.</Text>
      </View>}
    </View>
  )
}

/** After a take-over sign-in, an offer to save that login to the vault. Prompt only: Save opens a new login with
 *  the site filled in and you type the password; nothing is captured automatically. */
function SaveLoginCard({ card }: { card: SignInCard }) {
  const s = useStyles()
  const site = (card.site || '').replace(/^https:\/\//, '')
  const answer = (how: 'done' | 'skipped') => {
    haptic(how === 'done' ? 'success' : 'selection')
    useGroove.setState((st) => ({ signins: st.signins.map((c) => (c.id === card.id ? { ...c, done: how } : c)) }))
    void hub.rest('/api/signins/done', { id: card.id, how }).catch(() => {})
  }
  if (card.done) {
    return (
      <View style={[s.card, s.done]}>
        <Text style={s.detail}>{card.done === 'skipped' ? 'Skipped.' : `Added to your Vault for ${site || 'this site'}.`}</Text>
      </View>
    )
  }
  return (
    <View style={s.card}>
      <View style={s.titles}>
        <Text style={s.title}>Save this login to your Vault?</Text>
        <Text style={s.detail}>Save the {site || 'site'} login so your bots can sign in for you. You type the password — it never appears in chat.</Text>
      </View>
      <View style={s.actions}>
        <Pressable onPress={() => answer('skipped')} style={({ pressed }) => [s.btn, s.ghost, pressed && s.pressed]} accessibilityRole="button">
          <Text style={s.btnText}>Skip</Text>
        </Pressable>
        <Pressable onPress={() => { answer('done'); router.push({ pathname: '/vault', params: { add: 'login', ...(card.site ? { origin: card.site } : {}) } }) }}
          style={({ pressed }) => [s.btn, s.primary, pressed && s.pressed]} accessibilityRole="button">
          <Text style={[s.btnText, s.primaryText]}>Save</Text>
        </Pressable>
      </View>
    </View>
  )
}

/** Typing in a card, not in the message box: the box then stays down instead of riding the keyboard over the card's
 *  buttons (Owner's Amazon sign-in, 23 Dec 2026, KHA-133). */
export const useCardTyping = create<{ on: boolean }>(() => ({ on: false }))
const typing = { onFocus: () => useCardTyping.setState({ on: true }), onBlur: () => useCardTyping.setState({ on: false }) }

/** A bot reached a sign-in page (same card as the PC). Like Grok's Secure Form: you type the login here, the hub
 *  types it into the bot's page on your PC and presses Enter. The bot never sees it and it never goes in the chat. */
function LoginCard({ card }: { card: SignInCard }) {
  const colors = useColors()
  const s = useStyles()
  const bot = useGroove((st) => st.bots.find((b) => b.profile === card.profile))
  const name = bot?.name ?? 'The bot'
  useEffect(() => typing.onBlur, []) // a card that goes away while its field is open
  const buyer = card.profile === 'buyer'
  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [save, setSave] = useState(true)
  const passField = useRef<ComponentRef<typeof TextInput>>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const site = (card.site || '').replace(/^https:\/\/(www\.)?/, '')
  const ready = !busy && (!!user || !!pass)
  const finish = (updated: SignInCard, message: string) => {
    useGroove.setState((st) => ({ signins: upsertSignIn(st.signins, updated) }))
    void answerCard(card, message)
  }
  const submit = async () => {
    if (!ready) return
    const missing = loginMissing(user, pass, save)
    if (missing) {
      haptic('selection')
      setError(missing)
      if (user.trim()) passField.current?.focus()
      return
    }
    haptic('success')
    setBusy(true)
    setError('')
    try {
      const out = await hub.rest<{ error?: string; filled?: string[]; saved?: boolean; notSaved?: string; note?: string }>('/api/vault/login',
        { id: card.id, username: user, password: pass, save })
      if (out.error) throw new Error(out.error)
      setUser('')
      setPass('')
      const updated = { ...card, done: 'done' as const, filled: out.filled, saved: out.saved, notSaved: out.notSaved }
      finish(updated, out.note ? `${LOGIN_DONE(updated)} (${out.note})` : LOGIN_DONE(updated))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const skip = () => {
    haptic('selection')
    void hub.rest('/api/vault/login', { id: card.id, skip: true }).catch(() => {})
    finish({ ...card, done: 'skipped' }, LOGIN_SKIPPED)
  }
  /** The Buyer only: he uses Google (or Apple, a passkey) at this shop, so the hub sends a take-over card instead. */
  const google = async () => {
    haptic('selection')
    setBusy(true)
    setError('')
    try {
      const out = await hub.rest<{ error?: string }>('/api/vault/login', { id: card.id, google: true })
      if (out.error) throw new Error(out.error)
      useGroove.setState((st) => ({ signins: upsertSignIn(st.signins, { ...card, done: 'google' }) }))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }
  if (card.done) {
    return (
      <View style={[s.card, s.done]}>
        <Text style={s.detail}>{card.done === 'done' ? `${loginResult(card, site, name).title}. ${loginResult(card, site, name).detail}` : card.done === 'google' ? `Sign in to ${site} in ${name}'s browser, on the card below.` : `Sign-in skipped. ${name} carries on without it.`}</Text>
      </View>
    )
  }
  return (
    <View style={s.card}>
      <View style={s.head}>
        <View style={s.icon}><Icon name="key" size={15} color={colors.text} /></View>
        <View style={s.titles}>
          <Text style={s.title}>Sign in to {site}</Text>
          <Text style={s.detail}>{card.reason ? `${card.reason.replace(/[.\s]+$/, '')}. ` : ''}Type your login and it goes straight into {name}'s page on your computer. {name} never sees it. To fill it with Face ID, tap a field, then the key or Passwords above the keyboard.</Text>
          {!!error && <Text style={[s.detail, s.error]}>{error}</Text>}
        </View>
      </View>
      <View style={s.field}>
        <Text style={s.label}>Email or user name</Text>
        <TextInput {...typing} style={s.input} value={user} onChangeText={setUser} textContentType="username" autoComplete="off"
          autoCapitalize="none" autoCorrect={false} spellCheck={false} keyboardType="email-address" keyboardAppearance={colors.scheme} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => passField.current?.focus()} />
      </View>
      <View style={s.field}>
        <Text style={s.label}>Password</Text>
        <TextInput {...typing} ref={passField} style={s.input} value={pass} onChangeText={setPass} secureTextEntry textContentType="password" autoComplete="off"
          autoCapitalize="none" autoCorrect={false} spellCheck={false} keyboardAppearance={colors.scheme} returnKeyType="go" onSubmitEditing={() => void submit()} />
      </View>
      <View style={s.saveRow}>
        <Text style={[s.detail, { flex: 1 }]}>{buyer ? `Save it so ${name} signs in by itself next time` : 'Save to my Vault so bots sign in by themselves next time'}</Text>
        <Switch value={save} onValueChange={(v) => { haptic('selection'); setSave(v) }} />
      </View>
      <View style={s.actions}>
        <Pressable disabled={busy} onPress={skip} style={({ pressed }) => [s.btn, s.ghost, pressed && s.pressed]} accessibilityRole="button">
          <Text style={s.btnText}>Skip</Text>
        </Pressable>
        <Pressable disabled={!ready} onPress={() => void submit()} style={({ pressed }) => [s.btn, s.primary, !ready && s.off, (pressed || busy) && s.pressed]} accessibilityRole="button">
          <Text style={[s.btnText, s.primaryText]}>{busy ? 'Signing in…' : 'Sign in'}</Text>
        </Pressable>
      </View>
      {buyer && <Pressable disabled={busy} onPress={() => void google()} style={({ pressed }) => [s.btn, s.ghost, pressed && s.pressed]} accessibilityRole="button">
        <Text style={s.btnText}>I use Google or a passkey here</Text>
      </Pressable>}
    </View>
  )
}
/** A page in the bot's browser wants a code sent to you (same card as the PC): a 2-step sign-in or a bank check.
 *  The hub types it into the page on your PC and presses Enter; the bot never sees it. */
function CodeCard({ card }: { card: SignInCard }) {
  const colors = useColors()
  const s = useStyles()
  const bot = useGroove((st) => st.bots.find((b) => b.profile === card.profile))
  const name = bot?.name ?? 'The bot'
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const site = (card.site || '').replace(/^https:\/\//, '')
  const ready = !busy && !!code.trim()
  const finish = (updated: SignInCard, message: string) => {
    useGroove.setState((st) => ({ signins: upsertSignIn(st.signins, updated) }))
    void answerCard(card, message)
  }
  const submit = async () => {
    if (!ready) return
    haptic('success')
    setBusy(true)
    setError('')
    try {
      const out = await hub.rest<{ error?: string }>('/api/vault/code', { id: card.id, code })
      if (out.error) throw new Error(out.error)
      setCode('')
      const updated = { ...card, done: 'done' as const }
      finish(updated, CODE_DONE(updated))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const skip = () => {
    haptic('selection')
    void hub.rest('/api/vault/code', { id: card.id, skip: true }).catch(() => {})
    finish({ ...card, done: 'skipped' }, CODE_SKIPPED)
  }
  if (card.done) {
    return (
      <View style={[s.card, s.done]}>
        <Text style={s.detail}>{card.done === 'done' ? `Code sent to ${site}. ${name} carries on.` : `Code skipped. ${name} carries on without it.`}</Text>
      </View>
    )
  }
  return (
    <View style={s.card}>
      <View style={s.head}>
        <View style={s.icon}><Icon name="key" size={15} color={colors.text} /></View>
        <View style={s.titles}>
          <Text style={s.title}>Enter the code for {site}</Text>
          <Text style={s.detail}>{card.reason ? `${card.reason.replace(/[.\s]+$/, '')}. ` : ''}Type the code you got and it goes straight into {name}'s page on your PC. {name} never sees it.</Text>
          {!!error && <Text style={[s.detail, s.error]}>{error}</Text>}
        </View>
      </View>
      <View style={s.field}>
        <Text style={s.label}>Code</Text>
        <TextInput {...typing} style={s.input} value={code} onChangeText={setCode} textContentType="oneTimeCode" autoComplete="one-time-code"
          keyboardType="number-pad" maxLength={12} autoCorrect={false} spellCheck={false} keyboardAppearance={colors.scheme}
          returnKeyType="go" onSubmitEditing={() => void submit()} />
      </View>
      <View style={s.actions}>
        <Pressable disabled={busy} onPress={skip} style={({ pressed }) => [s.btn, s.ghost, pressed && s.pressed]} accessibilityRole="button">
          <Text style={s.btnText}>Skip</Text>
        </Pressable>
        <Pressable disabled={!ready} onPress={() => void submit()} style={({ pressed }) => [s.btn, s.primary, !ready && s.off, (pressed || busy) && s.pressed]} accessibilityRole="button">
          <Text style={[s.btnText, s.primaryText]}>{busy ? 'Sending…' : 'Send code'}</Text>
        </Pressable>
      </View>
    </View>
  )
}
/** A bot needs a login or a card that isn't in your Vault yet (botctl ask-login / ask-card; same card as the PC).
 *  You type it here and the hub saves it with Hermes' vault for every bot. Nothing goes into a page or the chat;
 *  the bot only hears the saved item's name. */
function VaultAddCard({ card }: { card: SignInCard }) {
  const colors = useColors()
  const s = useStyles()
  const bot = useGroove((st) => st.bots.find((b) => b.profile === card.profile))
  const name = bot?.name ?? 'The bot'
  const want = card.want === 'card' ? 'card' : 'login'
  const fields = VAULT_FIELDS[want].filter((f) => f.name !== 'origin' && f.name !== 'bank' && f.name !== 'billing_postal_code')
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const bots = useGroove((st) => st.bots)
  const unavailable = (card.unavailable ?? []).map((p) => bots.find((b) => b.profile === p)?.name ?? p).join(', ')
  const outcome = unavailable ? `Couldn’t save for ${unavailable}.` : `${name} carries on.`
  const site = (card.site || '').replace(/^https:\/\//, '')
  const ready = !busy && fields.every((f) => f.optional || (values[f.name] ?? '').trim())
  const change = (k: string, v: string) => setValues((old) => ({ ...old, [k]: k === 'card_number' ? groupCard(v) : k === 'expiry' ? formatExpiry(v) : v }))
  const answer = async (skip: boolean) => {
    if (busy || (!skip && !ready)) return
    setBusy(true)
    setError('')
    try {
      const { updated, message } = await answerVaultRequest(card, skip ? null : values, (body) => hub.rest('/api/vault/ask', body))
      setValues({})
      haptic(skip ? 'selection' : 'success')
      useGroove.setState((st) => ({ signins: upsertSignIn(st.signins, updated) }))
      if (message) void answerCard(card, message)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }
  if (card.done) {
    return (
      <View style={[s.card, s.done]}>
        <Text style={s.detail}>{card.done === 'done' ? `Saved to your Vault${card.label ? `: ${card.label}` : ''}. ${outcome}` : `Not added. ${name} carries on without it.`}</Text>
      </View>
    )
  }
  return (
    <View style={s.card}>
      <View style={s.head}>
        <View style={s.icon}><Icon name={want === 'card' ? 'creditcard' : 'key'} size={15} color={colors.text} /></View>
        <View style={s.titles}>
          <Text style={s.title}>{want === 'card' ? 'Add a card to your Vault' : `Add your ${site} login`}</Text>
          <Text style={s.detail}>{card.reason ? `${card.reason.replace(/[.\s]+$/, '')}. ` : ''}Saved encrypted on your PC for every bot. {name} never sees it and it never goes in the chat.</Text>
          {!!error && <Text style={[s.detail, s.error]}>{error}</Text>}
        </View>
      </View>
      {want === 'card' ? <CardFace item={previewCard(values, '')} /> : null}
      {fields.map((f) => (
        <View key={f.name} style={s.field}>
          <Text style={s.label}>{f.label}{f.optional ? ' (optional)' : ''}</Text>
          <TextInput style={s.input} value={values[f.name] ?? ''} onChangeText={(v) => change(f.name, v)} placeholder={f.placeholder}
            placeholderTextColor={colors.text4} secureTextEntry={f.type === 'password'} autoComplete="off" autoCapitalize={f.name === 'cardholder_name' ? 'words' : 'none'}
            textContentType={f.name === 'password' ? 'password' : f.name === 'username' ? 'username' : 'none'}
            keyboardType={f.inputMode === 'numeric' ? 'number-pad' : f.name === 'username' ? 'email-address' : 'default'}
            autoCorrect={false} spellCheck={false} keyboardAppearance={colors.scheme} />
        </View>
      ))}
      <View style={s.actions}>
        <Pressable disabled={busy} onPress={() => void answer(true)} style={({ pressed }) => [s.btn, s.ghost, pressed && s.pressed]} accessibilityRole="button">
          <Text style={s.btnText}>Not now</Text>
        </Pressable>
        <Pressable disabled={!ready} onPress={() => void answer(false)} style={({ pressed }) => [s.btn, s.primary, !ready && s.off, (pressed || busy) && s.pressed]} accessibilityRole="button">
          <Text style={[s.btnText, s.primaryText]}>{busy ? 'Saving…' : 'Save to Vault'}</Text>
        </Pressable>
      </View>
    </View>
  )
}
/** A bot is at a checkout and asks to use your saved card there (same card as the PC). Allow gives it that card for
 *  this one site; the vault on the PC fills the number, which never reaches the bot or the chat. */
function PayCard({ card }: { card: SignInCard }) {
  const colors = useColors()
  const s = useStyles()
  const bot = useGroove((st) => st.bots.find((b) => b.profile === card.profile))
  const name = bot?.name ?? 'The bot'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const site = (card.site || '').replace(/^https:\/\//, '')
  const answer = async (choice: 'allow' | 'deny') => {
    haptic(choice === 'allow' ? 'success' : 'selection')
    setBusy(true)
    setError('')
    try {
      const out = await hub.rest<{ done?: 'done' | 'skipped'; handle?: string; error?: string }>('/api/vault/allow', { id: card.id, choice })
      if (out.error) throw new Error(out.error)
      const updated = { ...card, done: out.done ?? (choice === 'allow' ? 'done' : 'skipped'), handle: out.handle || card.handle }
      useGroove.setState((st) => ({ signins: upsertSignIn(st.signins, updated) }))
      void useGroove.getState().send(card.profile, choice === 'allow' ? payAllowed(updated) : PAY_DENIED)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }
  if (card.done) {
    return (
      <View style={[s.card, s.done]}>
        <Text style={s.detail}>{card.done === 'done' ? `Card allowed on ${site}. ${name} is paying ${card.reason || ''} with ${card.label || 'your card'}${card.auto ? ' (under your automatic limit)' : ''}.` : `Payment skipped. ${name} won't pay.`}</Text>
      </View>
    )
  }
  return (
    <View style={s.card}>
      <View style={s.head}>
        <View style={s.icon}><Icon name="creditcard" size={15} color={colors.text} /></View>
        <View style={s.titles}>
          <Text style={s.title}>Use your card on {site}?</Text>
          <Text style={s.detail}>{name} wants to pay for {card.reason || 'an order'} with {card.label || 'your saved card'}. The card number stays in your vault; {name} never sees it.</Text>
          {!!error && <Text style={[s.detail, s.error]}>{error}</Text>}
        </View>
      </View>
      <View style={s.actions}>
        <Pressable disabled={busy} onPress={() => void answer('deny')} style={({ pressed }) => [s.btn, s.ghost, pressed && s.pressed]} accessibilityRole="button">
          <Text style={s.btnText}>Not now</Text>
        </Pressable>
        <Pressable disabled={busy} onPress={() => void answer('allow')} style={({ pressed }) => [s.btn, s.primary, (pressed || busy) && s.pressed]} accessibilityRole="button">
          <Text style={[s.btnText, s.primaryText]}>{busy ? 'Allowing…' : 'Allow'}</Text>
        </Pressable>
      </View>
    </View>
  )
}

/** A bot asked you to sign in to a connector. The service's own page opens; the bot never sees the account. */
export function SignIn({ card }: { card: SignInCard }) {
  if (card.kind === 'pay') return <PayCard card={card} />
  if (card.kind === 'login') return <LoginCard card={card} />
  if (card.kind === 'code') return <CodeCard card={card} />
  if (card.kind === 'vault-add') return <VaultAddCard key={`${card.id}-${card.done || 'open'}`} card={card} />
  if (card.kind === 'takeover') return <TakeoverCard card={card} />
  if (card.kind === 'save-login') return <SaveLoginCard card={card} />
  return <ConnectorSignIn card={card} />
}

function ConnectorSignIn({ card }: { card: SignInCard }) {
  const colors = useColors()
  const s = useStyles()
  const [opened, setOpened] = useState(false)
  const [checked, setState] = useState<SignInState | 'checking'>('waiting')
  // The hub closes a card Hermes opened in a chat once it is answered or over (KHA-166).
  const skipped = card.done === 'skipped'
  const state = card.done === 'done' ? 'connected' : checked
  const name = connectorName(card.slug)
  const check = () => {
    if (!card.operation) return
    setState('checking')
    hub.rest<{ settled?: boolean; state?: string }>('/api/connectors/connect', { operation: card.operation })
      .then((r) => { const next = signInState(r); setState(next); if (next === 'connected') haptic('success') }, () => setState('waiting'))
  }
  const notNow = () => {
    useGroove.setState((g) => ({ signins: upsertSignIn(g.signins, { ...card, done: 'skipped' }) }))
    void hub.rest('/api/signins/done', { id: card.id, how: 'skipped' }).catch(() => {})
  }
  const done = state === 'connected'
  return (
    <View style={[s.card, (done || skipped) && s.done]}>
      <View style={s.head}>
        <View style={s.icon}><Icon name="person.crop.circle" size={15} color={colors.text} /></View>
        <View style={s.titles}>
          <Text style={s.title}>Sign in to {name}</Text>
          <Text style={s.detail}>{done ? 'Connected. The bot can carry on.' : skipped ? 'Not connected.' : state === 'failed' ? 'That sign-in didn\'t work. Try again.' : card.reason || `The bot needs ${name} for this.`}</Text>
        </View>
      </View>
      {!done && !skipped && (
        <View style={s.actions}>
          <Pressable onPress={notNow} style={({ pressed }) => [s.btn, pressed && s.pressed]} accessibilityRole="button">
            <Text style={s.btnText}>Not now</Text>
          </Pressable>
          {opened && !!card.operation && (
            <Pressable disabled={state === 'checking'} onPress={check} style={({ pressed }) => [s.btn, pressed && s.pressed]} accessibilityRole="button">
              <Text style={s.btnText}>{state === 'checking' ? 'Checking…' : 'I signed in'}</Text>
            </Pressable>
          )}
          <Pressable onPress={() => { setOpened(true); openLink(card.url) }} style={({ pressed }) => [s.btn, s.primary, pressed && s.pressed]} accessibilityRole="button">
            <Text style={[s.btnText, s.primaryText]}>Sign in</Text>
          </Pressable>
        </View>
      )}
    </View>
  )
}

/** Recent sign-in cards are placed in the transcript at their original time. */
export function useSignIns(profile: string) {
  const conn = useGroove((s) => s.conn)
  const signins = useGroove((s) => s.signins)
  useEffect(() => {
    if (conn !== 'open') return
    hub.rest<{ signins: SignInCard[] }>(`/api/signins?profile=${encodeURIComponent(profile)}`).then((d) => {
      // New cards, and answers given on another device while the app was closed.
      const signins = (d.signins ?? []).reduce((all, c) => upsertSignIn(all, { ...c, at: c.at * 1000 }), useGroove.getState().signins)
      useGroove.setState({ signins })
    }).catch(() => {})
  }, [profile, conn])
  return signins
}

export function SecureAsks({ profile }: { profile: string }) {
  const s = useStyles()
  const asks = useGroove((s) => s.asks)
  const shown = asks.filter((a) => a.profile === profile && (a.status === 'open' || Date.now() - a.at < 300_000))
  if (!shown.length) return null
  return (
    <View style={s.list}>
      {shown.map((a) => <Card key={a.id} ask={a} />)}
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  list: { gap: 8, marginTop: 8 },
  card: { alignSelf: 'stretch', maxWidth: 420, gap: 10, padding: 14, borderRadius: 18, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.groupLine },
  done: { opacity: 0.6, paddingVertical: 10 },
  head: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  icon: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center' },
  titles: { flex: 1, gap: 2 },
  title: { color: colors.text, fontSize: 16, fontFamily: font.semibold, fontWeight: '600' },
  detail: { color: colors.text3, fontSize: 14, lineHeight: 19 },
  field: { gap: 4 },
  label: { color: colors.text3, fontSize: 12 },
  input: { height: 44, borderRadius: 12, backgroundColor: colors.control, paddingHorizontal: 12, color: colors.text, fontSize: 17 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  saveRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  btn: { height: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: colors.control, justifyContent: 'center' },
  btnText: { color: colors.text, fontSize: 15, fontWeight: '500' },
  primary: { backgroundColor: colors.text },
  primaryText: { color: colors.onPrimary },
  off: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  error: { color: '#ff6b6b' },
  ghost: { backgroundColor: 'transparent' },
  compHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  compLabel: { color: colors.text3, fontSize: 13 },
  preview: { aspectRatio: 16 / 10, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.bgDeep, alignItems: 'center', justifyContent: 'center' },
  previewText: { color: colors.text4, fontSize: 13 },
  shield: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  shieldText: { flex: 1, color: colors.text4, fontSize: 12, lineHeight: 17 },
}))
