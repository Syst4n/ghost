/** The mascot shape grid and color dots, shared by Create New Bot and Edit Bot. */
import { Pressable, StyleSheet, View } from 'react-native'
import { COLORS, SHAPES } from '@shared/lib/avatarShapes'
import { haptic } from '../lib/haptics'
import { Avatar } from './Avatar'
import { PressScale } from './Motion'
import { useColors, themedStyles } from '../theme'

export function AvatarPicker({ shape, color, onShape, onColor }: { shape: string; color: string; onShape: (s: string) => void; onColor: (c: string) => void }) {
  const colors = useColors()
  const s = useStyles()
  return (
    <>
      <View style={s.grid}>
        {SHAPES.map((sh) => (
          <PressScale key={sh} onPress={() => { haptic('selection'); onShape(sh) }} style={[s.shape, sh === shape && s.picked]} scaleTo={0.9} accessibilityLabel={`Shape ${sh}`} accessibilityState={{ selected: sh === shape }}>
            <Avatar bot={{ color, shape: sh, avatar: null }} size={48} />
          </PressScale>
        ))}
      </View>
      <View style={[s.grid, s.colors]}>
        {COLORS.map((c) => (
          <Pressable key={c} onPress={() => { haptic('selection'); onColor(c) }} hitSlop={4} accessibilityLabel={`Color ${c}`} accessibilityState={{ selected: c === color }}
            style={[s.colorRing, c === color && { borderColor: colors.text3 }]}>
            <View style={[s.color, { backgroundColor: c }]} />
          </Pressable>
        ))}
      </View>
    </>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, alignSelf: 'stretch' },
  shape: { width: 60, height: 60, borderRadius: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
  picked: { borderColor: colors.text3, backgroundColor: colors.subtle },
  // 22 colours: seven to a row on a phone, a little tighter than the shapes.
  colors: { gap: 6, paddingHorizontal: 4 },
  colorRing: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: 'transparent', alignItems: 'center', justifyContent: 'center' },
  color: { width: 32, height: 32, borderRadius: 16 },
}))
