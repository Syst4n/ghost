/** Edit Bot: name, what it does, its job (written into the bot's SOUL.md on the PC), model, skills and look.
 *  Text fields save on Done; the model saves as soon as it is picked. */
import { useState } from 'react'
import { ActionSheetIOS, ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { CHAT_ACCENTS } from '@shared/lib/avatarShapes'
import { router, useLocalSearchParams } from 'expo-router'
import * as ImagePicker from 'expo-image-picker'
import { useGroove } from '../lib/store'
import { hub } from '../lib/hub'
import { haptic } from '../lib/haptics'
import { Avatar } from '../components/Avatar'
import { AvatarPicker } from '../components/AvatarPicker'
import { GlassButton } from '../components/GlassButton'
import { Card, Label, Row } from '../components/Grouped'
import { Icon } from '../components/Icon'
import { PressScale } from '../components/Motion'
import { Sheet, SheetAction } from '../components/SheetHeader'
import { accentFor, useColors, themedStyles } from '../theme'

export default function EditBot() {
  const colors = useColors()
  const s = useStyles()
  const { profile } = useLocalSearchParams<{ profile: string }>()
  const bot = useGroove((s) => s.bots.find((b) => b.profile === profile))
  const updateBot = useGroove((s) => s.updateBot)
  const [name, setName] = useState(bot?.name ?? '')
  const [role, setRole] = useState(bot?.role ?? '')
  const [job, setJob] = useState(bot?.description ?? '')
  const [shape, setShape] = useState(bot?.shape ?? 'disc')
  const [color, setColor] = useState(bot?.color ?? '#905AFB')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The photo saves on its own, right away (like the model): `photo` shows the picked one until the roster has it.
  const [photo, setPhoto] = useState<string | null | undefined>(undefined)
  const [photoBusy, setPhotoBusy] = useState(false)
  if (!bot) return <Sheet title="Edit Bot" />
  const shown = photo === undefined ? bot.avatar : photo
  // Deleting is for good, so the bot's name is typed to confirm (the hub checks it too).
  const confirmDelete = () => {
    haptic('selection')
    Alert.prompt(`Delete ${bot.name}?`, `Its chats, memory and routines are removed for good, and your other bots are told it no longer exists. Type ${bot.name} to confirm.`,
      [{ text: 'Cancel', style: 'cancel' }, {
        text: 'Delete', style: 'destructive', onPress: (typed?: string) => {
          hub.rest('/api/bots/delete', { profile, confirm: typed ?? '' })
            .then(() => { haptic('success'); void useGroove.getState().loadRoster(); router.dismissAll() })
            .catch((e: Error) => setError(e.message))
        },
      }], 'plain-text')
  }
  const jobChanged = job.trim() !== (bot.description ?? '').trim()
  const changed = jobChanged || name.trim() !== bot.name || role.trim() !== (bot.role ?? '') || shape !== bot.shape || color !== bot.color
  const ready = name.trim().length > 0 && (!jobChanged || job.trim().length > 0) && !busy

  const save = async () => {
    if (!changed) return router.back()
    if (!ready) return
    setBusy(true)
    setError('')
    try {
      await updateBot(profile, { name: name.trim(), role: role.trim(), shape, color }, jobChanged ? job.trim() : undefined)
      haptic('success')
      router.back()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  const sendPhoto = async (pick: { uri: string; mime: string } | null) => {
    setPhotoBusy(true)
    try {
      await hub.setAvatar(profile, pick)
      setPhoto(pick ? pick.uri : null)
      haptic('success')
      void useGroove.getState().loadRoster()
    } catch (e) {
      Alert.alert('Photo not saved', (e as Error).message)
    } finally {
      setPhotoBusy(false)
    }
  }
  const pickPhoto = async (camera: boolean) => {
    if (camera) {
      const perm = await ImagePicker.requestCameraPermissionsAsync()
      if (!perm.granted) return Alert.alert('Camera is off', 'Allow the camera for Ghost Bot in Settings to take a photo.')
    }
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 }
    const res = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options)
    const a = res.canceled ? undefined : res.assets[0]
    if (a) await sendPhoto({ uri: a.uri, mime: a.mimeType || 'image/jpeg' })
  }
  // The pencil on the avatar: choose or take a photo, or remove it (shape and color are below).
  const editPhoto = () => {
    haptic('selection')
    const options = ['Choose Photo', 'Take Photo', ...(shown ? ['Remove Photo'] : []), 'Cancel']
    const run = (i: number) => {
      if (i === 0) void pickPhoto(false)
      else if (i === 1) void pickPhoto(true)
      else if (shown && i === 2) void sendPhoto(null)
    }
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions({
        title: `${bot.name}'s picture`, message: 'Without a photo, the shape and color below are used.',
        options, cancelButtonIndex: options.length - 1, destructiveButtonIndex: shown ? 2 : undefined,
      }, run)
    } else {
      void pickPhoto(false)
    }
  }

  return (
    <Sheet title="Edit Bot" contentStyle={s.content}
      left={<GlassButton icon="xmark" label="Cancel" onPress={() => router.back()} />}
      right={<SheetAction label="Done" onPress={() => void save()} busy={busy} disabled={!ready} />}>
      <PressScale style={s.preview} onPress={editPhoto} disabled={photoBusy} accessibilityRole="button" accessibilityLabel="Change picture" hitSlop={8}>
        <Avatar bot={{ ...bot, avatar: shown ?? null, color, shape }} size={110} />
        {photoBusy ? <View style={s.photoBusy}><ActivityIndicator color={colors.text} /></View> : null}
        <View style={s.pencil}><Icon name="pencil" size={14} color={colors.text} /></View>
      </PressScale>
      <Label>Name</Label>
      <TextInput style={s.field} value={name} onChangeText={setName} placeholder="Name" placeholderTextColor={colors.text4}
        keyboardAppearance={colors.scheme} maxLength={40} returnKeyType="done" />
      <Label>What it does</Label>
      <TextInput style={[s.field, s.multi]} value={role} onChangeText={setRole} placeholder="Shopping, home lights, research…" placeholderTextColor={colors.text4}
        keyboardAppearance={colors.scheme} maxLength={80} multiline />
      <Label>Job</Label>
      <TextInput style={[s.field, s.job]} value={job} onChangeText={setJob} placeholder="What this bot is for, what it should always do, and what it must never do."
        placeholderTextColor={colors.text4} keyboardAppearance={colors.scheme} maxLength={4000} multiline />
      <Text style={s.note}>Saved into the bot's own instructions on the PC. The Ghost Bot notes on how to reply and stay safe are kept.</Text>
      <Label>Brain</Label>
      <Card>
        <Row title="Skills" onPress={() => router.push({ pathname: '/bot-skills', params: { profile } })} />
      </Card>
      <Label>Appearance</Label>
      {shown ? <Text style={s.note}>This bot has a photo. Shape and color show where the photo can't (and if you remove the photo).</Text> : null}
      <View style={s.pickers}><AvatarPicker shape={shape} color={color} onShape={setShape} onColor={setColor} /></View>
      {/* Chat color: your bubbles and the send button. Auto follows the avatar's color (Owner, 2026-11-21). Saves at once. */}
      <Label>Chat color</Label>
      <View style={s.accents}>
        {[null, ...CHAT_ACCENTS].map((c) => {
          const on = (bot.chatAccent ?? null) === c
          return (
            <Pressable key={c ?? 'auto'} onPress={() => { haptic('selection'); void updateBot(profile, { chatAccent: c }) }}
              accessibilityRole="button" accessibilityLabel={c ? `Chat color ${c}` : 'Chat color Auto, follows the avatar'}
              style={[s.accent, { backgroundColor: c ?? accentFor(colors, { ...bot, chatAccent: null }).bubble }, on && s.accentOn]}>
              {!c && <Text style={s.accentAuto}>Auto</Text>}
            </Pressable>
          )
        })}
      </View>
      {profile !== 'default' && (
        <>
          <Label>Danger zone</Label>
          <Card>
            <Row title="Delete Bot" danger chevron={false} onPress={() => confirmDelete()} />
          </Card>
          <Text style={s.note}>Removes the bot, its chats, memory and routines for good. Your other bots are told it no longer exists. A backup stays on your PC.</Text>
        </>
      )}
      {!!error && <Text style={s.error}>{error}</Text>}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 10 },
  preview: { alignSelf: 'center', marginVertical: 12 },
  photoBusy: { position: 'absolute', top: 0, left: 0, width: 110, height: 110, borderRadius: 55, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  pencil: { position: 'absolute', right: -2, bottom: 0, width: 36, height: 36, borderRadius: 18, backgroundColor: colors.control, borderWidth: 2, borderColor: colors.sheet, alignItems: 'center', justifyContent: 'center' },
  field: { backgroundColor: colors.group, borderRadius: 20, paddingHorizontal: 18, height: 54, color: colors.text, fontSize: 18 },
  multi: { height: 84, paddingTop: 16, textAlignVertical: 'top' },
  job: { height: 160, paddingTop: 16, fontSize: 16, lineHeight: 22, textAlignVertical: 'top' },
  note: { color: colors.text4, fontSize: 13, marginHorizontal: 16 },
  pickers: { gap: 18, marginTop: 6 },
  accents: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginHorizontal: 8, marginTop: 4 },
  accent: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  accentOn: { borderWidth: 3, borderColor: colors.text },
  accentAuto: { color: colors.text, fontSize: 10, fontWeight: '700' },
  error: { color: colors.danger, fontSize: 14, textAlign: 'center' },
}))
