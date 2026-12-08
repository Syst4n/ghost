/** Settings > General > Opens first (Owner, 8 Dec 2026: "choose which chat bot the Bot page in the dock opens, the bot
 *  that opens when we first open the app, on the phone or on the PC"). One choice kept on the PC's hub, so the iPhone's
 *  Home (and its dock button) and the PC app's first chat agree. Automatic = the main bot, as before. */
import { useState } from 'react'
import { Alert, StyleSheet, Text } from 'react-native'
import { homeBot, pickedHomeBot } from '@shared/lib/home'
import { hub } from '../lib/hub'
import { useGroove } from '../lib/store'
import { haptic } from '../lib/haptics'
import { Avatar } from './Avatar'
import { Card, Label, Row } from './Grouped'
import { Icon } from './Icon'
import { font, useColors, themedStyles } from '../theme'

export function HomeBotSetting() {
  const colors = useColors()
  const s = useStyles()
  const bots = useGroove((s) => s.bots)
  const loadRoster = useGroove((s) => s.loadRoster)
  const visible = bots.filter((b) => !b.hidden)
  const saved = pickedHomeBot(visible)?.profile ?? ''
  // Shows the tap at once; the hub's roster brings the saved choice back to both apps.
  const [chosen, setChosen] = useState<string>()
  const current = chosen ?? saved
  const automatic = homeBot(visible.map((b) => ({ ...b, home: false })))

  const pick = (profile: string) => {
    if (profile === current) return
    setChosen(profile)
    hub.rest('/api/home-bot', { profile })
      .then(() => loadRoster())
      .then(() => { setChosen(undefined); haptic('success') })
      .catch((e: Error) => { setChosen(undefined); Alert.alert('Not saved', e.message) })
  }
  const tick = <Icon name="checkmark" size={17} color={colors.actionBlue} />

  if (!visible.length) return null
  return (
    <>
      <Label>Opens first</Label>
      <Card icons>
        <Row icon="sparkles" iconColor="#9a9aa0" title="Automatic" chevron={false}
          subtitle={automatic ? `The main bot, ${automatic.name}` : 'The main bot'}
          right={current ? undefined : tick} onPress={() => pick('')} />
        {visible.map((b) => (
          <Row key={b.profile} title={b.name} subtitle={b.role || undefined} chevron={false}
            left={<Avatar bot={b} size={26} />} right={current === b.profile ? tick : undefined} onPress={() => pick(b.profile)} />
        ))}
      </Card>
      <Text style={s.note}>The bot on Home and in the dock here, and the chat the app on your PC opens with.</Text>
    </>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  note: { color: colors.text3, fontFamily: font.text, fontSize: 13, lineHeight: 18, marginHorizontal: 18, marginTop: -8 },
}))
