/** Settings > Version history on the iPhone: the logo, the version with its Beta label, and what each version
 *  brought (the same list as the PC, from app/src/lib/releases.ts). */
import { Image, StyleSheet, Text, View } from 'react-native'
import Constants from 'expo-constants'
import { APP_VERSION, BETA, RELEASES } from '@shared/lib/releases'
import { Sheet } from '../../components/SheetHeader'
import { font, themedStyles } from '../../theme'

export default function Versions() {
  const s = useStyles()
  const version = Constants.expoConfig?.version ?? APP_VERSION
  return (
    <Sheet title="Version history" contentStyle={s.content}>
      <View style={s.hero}>
        <Image source={require('../../../assets/icon.png')} style={s.logo} />
        <Text style={s.name}>Ghost Bot</Text>
        <View style={s.line}>
          <Text style={s.version}>Version {version}</Text>
          {BETA ? <Text style={s.beta}>BETA</Text> : null}
        </View>
        <Text style={s.hint}>A beta for you only. Updates come from your PC and install only when you tap Update.</Text>
      </View>
      {RELEASES.map((r) => (
        <View key={r.version} style={s.card}>
          <View style={s.line}>
            <Text style={s.title}>{r.version}</Text>
            {r.version === version ? <Text style={s.now}>This iPhone</Text> : null}
            <Text style={s.date}>{r.date}</Text>
          </View>
          {r.notes.map((n) => <Text key={n} style={s.note}>• {n}</Text>)}
        </View>
      ))}
    </Sheet>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 12 },
  hero: { alignItems: 'center', gap: 6, paddingVertical: 12 },
  logo: { width: 84, height: 84, borderRadius: 20 },
  name: { color: colors.text, fontSize: 22, fontFamily: font.semibold, fontWeight: '600', marginTop: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  version: { color: colors.text2, fontSize: 15 },
  beta: { color: colors.onPrimary, backgroundColor: colors.warn, fontSize: 11, fontFamily: font.semibold, fontWeight: '700', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, overflow: 'hidden', letterSpacing: 0.5 },
  hint: { color: colors.text3, fontSize: 13, lineHeight: 18, textAlign: 'center', paddingHorizontal: 12 },
  card: { backgroundColor: colors.surface, borderRadius: 18, padding: 16, gap: 6 },
  title: { color: colors.text, fontSize: 17, fontFamily: font.semibold, fontWeight: '600' },
  now: { color: colors.text3, fontSize: 12 },
  date: { flex: 1, textAlign: 'right', color: colors.text4, fontSize: 13 },
  note: { color: colors.text2, fontSize: 15, lineHeight: 21 },
}))
