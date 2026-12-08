/**
 * Sheets: a scrolling page with a floating header (round glass X, centered title, an optional button on the right),
 * the way Grok Bot's sheets look. Content slides under the header and fades out behind it.
 *
 * Why the list comes first and the header is drawn over it:
 * react-native-screens resizes a form sheet's ScrollView to the whole sheet from native code. When the header came
 * first and the list second, the iPhone placed the list at the very top of the sheet, on top of the header:
 * descriptions ran into the title, and the X / Save / Done buttons could not be tapped (the list took the touch).
 * Fix (2026-11-17): full-height sheets are iOS page sheets (presentation 'modal' in _layout.tsx), where nothing
 * resizes the list from native code: the list fills the sheet and the header floats above it in z-order, so the
 * buttons always get taps. Half-height form sheets pass `half` and keep the header-above-list flow they always had.
 * (Putting the list first inside a full-height form sheet left it empty on the iPhone.)
 */
import { useState, type ReactNode } from 'react'
import { ActivityIndicator, ScrollView, StyleSheet, Text, View, type ScrollViewProps, type StyleProp, type ViewStyle } from 'react-native'
import { router } from 'expo-router'
import { LinearGradient } from 'expo-linear-gradient'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { KeyboardStickyView } from 'react-native-keyboard-controller'
import { GlassButton } from './GlassButton'
import { PressScale } from './Motion'
import { size, useColors, themedStyles } from '../theme'

/** Room above the header row. 8 more than the side margin, so the X and the title sit clear of the sheet's top
 *  edge and its shade (Owner asked several times, last on 8 Dec 2026). */
const TOP = size.edge + 8
/** Header height before it is measured: top padding, a 44 button, bottom padding. */
export const SHEET_HEAD = TOP + size.button + 10
const HEAD_GUESS = SHEET_HEAD
/** How far the header's fade reaches below the header. Content starts under it. */
export const FADE_BELOW = 14

/** The header row on its own: X on the left, centered title, optional right button. */
export function SheetHeader({ title, right, left, onClose }: { title?: string; right?: ReactNode; left?: ReactNode; onClose?: () => void }) {
  const s = useStyles()
  // The title stays centered on the sheet and keeps clear of the wider side (two buttons, a Save pill...).
  const [sides, setSides] = useState({ l: size.button, r: size.button })
  const inset = size.edge + Math.max(sides.l, sides.r) + 8
  return (
    <View style={s.row} pointerEvents="box-none">
      <View style={s.side} pointerEvents="box-none" onLayout={(e) => { const w = Math.round(e.nativeEvent.layout.width); setSides((v) => (v.l === w ? v : { ...v, l: w })) }}>
        {left ?? <GlassButton icon="xmark" label="Close" onPress={onClose ?? (() => router.back())} />}
      </View>
      {title ? <Text style={[s.title, { left: inset, right: inset }]} numberOfLines={1} pointerEvents="none">{title}</Text> : null}
      <View style={[s.side, s.right]} pointerEvents="box-none" onLayout={(e) => { const w = Math.round(e.nativeEvent.layout.width); setSides((v) => (v.r === w ? v : { ...v, r: w })) }}>
        {right}
      </View>
    </View>
  )
}

type SheetProps = {
  title?: string
  right?: ReactNode
  left?: ReactNode
  onClose?: () => void
  /** More header content under the title row (e.g. filter chips). It floats with the header. */
  below?: ReactNode
  /** Something pinned to the bottom of the sheet (e.g. a search bar). Content gets room for it. */
  footer?: ReactNode
  children?: ReactNode
  contentStyle?: StyleProp<ViewStyle>
  scrollProps?: Omit<ScrollViewProps, 'children' | 'contentContainerStyle' | 'style'>
  /** For a half-height form sheet (sheetAllowedDetents like [0.6, 1]): the header sits above the list in the flow,
   *  the layout those sheets have always used on the iPhone. Full-height sheets are page sheets and float the header. */
  half?: boolean
}

export function Sheet({ title, right, left, onClose, below, footer, children, contentStyle, scrollProps, half }: SheetProps) {
  const colors = useColors()
  const s = useStyles()
  const insets = useSafeAreaInsets()
  const [head, setHead] = useState(HEAD_GUESS)
  const [foot, setFoot] = useState(0)
  const bottom = (footer ? foot : Math.max(insets.bottom, 12)) + 28
  if (half) {
    return (
      <View style={s.sheet}>
        {/* Unflattened, so react-native-screens sizes the list below it. */}
        <View collapsable={false} style={s.halfHead}>
          <SheetHeader title={title} right={right} left={left} onClose={onClose} />
          {below ? <View style={s.below}>{below}</View> : null}
        </View>
        <ScrollView
          style={s.scroll}
          contentContainerStyle={[s.content, contentStyle, { paddingTop: 6, paddingBottom: bottom }]}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          {...scrollProps}
        >
          {children}
        </ScrollView>
        {footer ? (
          <View style={s.foot} pointerEvents="box-none" onLayout={(e) => setFoot(Math.round(e.nativeEvent.layout.height))}>
            <LinearGradient colors={[colors.sheet + '00', colors.sheet + 'f0', colors.sheet]} locations={[0, 0.4, 1]} style={s.footFade} pointerEvents="none" />
            {footer}
          </View>
        ) : null}
      </View>
    )
  }
  return (
    <View style={s.sheet}>
      {/* First child on purpose, see the note at the top of this file. */}
      <ScrollView
        style={s.scroll}
        // The first thing on the page starts below the header's fade (FADE_BELOW), not inside it: the shade covered
        // the top of the 7/30/90 days pills and the Vault card (Owner, 8 Dec 2026).
        contentContainerStyle={[s.content, contentStyle, { paddingTop: head + FADE_BELOW + 6, paddingBottom: bottom }]}
        scrollIndicatorInsets={{ top: head, bottom: footer ? foot : 0 }}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        {...scrollProps}
      >
        {children}
      </ScrollView>
      <View style={s.head} pointerEvents="box-none" onLayout={(e) => setHead(Math.round(e.nativeEvent.layout.height))}>
        <LinearGradient colors={[colors.sheet, colors.sheet, colors.sheet + 'e6', colors.sheet + '00']} locations={[0, 0.62, 0.84, 1]}
          style={s.headFade} pointerEvents="none" />
        <SheetHeader title={title} right={right} left={left} onClose={onClose} />
        {below ? <View style={s.below}>{below}</View> : null}
      </View>
      {footer ? (
        <View style={s.foot} pointerEvents="box-none" onLayout={(e) => setFoot(Math.round(e.nativeEvent.layout.height))}>
          <LinearGradient colors={[colors.sheet + '00', colors.sheet + 'f0', colors.sheet]} locations={[0, 0.4, 1]} style={s.footFade} pointerEvents="none" />
          {/* Rides up with the keyboard, like Grok's bottom bars. */}
          <KeyboardStickyView offset={{ closed: 0, opened: Math.max(insets.bottom - 6, 0) }}>{footer}</KeyboardStickyView>
        </View>
      ) : null}
    </View>
  )
}

const useStyles = themedStyles(colors => StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.sheet },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, gap: 10 },
  head: { position: 'absolute', top: 0, left: 0, right: 0, paddingBottom: 10 },
  headFade: { position: 'absolute', top: 0, left: 0, right: 0, bottom: -FADE_BELOW },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: size.edge, paddingTop: TOP, minHeight: TOP + size.button },
  side: { minWidth: size.button, minHeight: size.button, justifyContent: 'center', zIndex: 1 },
  right: { alignItems: 'flex-end' },
  title: { position: 'absolute', top: TOP, height: size.button, lineHeight: size.button, textAlign: 'center', color: colors.text, fontSize: 17, fontWeight: '600' },
  below: { paddingTop: 10 },
  halfHead: { paddingBottom: 10, backgroundColor: colors.sheet },
  foot: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  footFade: { position: 'absolute', top: -30, left: 0, right: 0, bottom: 0 },
}))

/** The white pill button used for Save / Done / Create in sheet headers. */
const useSheetAction = themedStyles(colors => StyleSheet.create({
  button: { height: size.button, paddingHorizontal: 20, borderRadius: size.button / 2, backgroundColor: colors.text, justifyContent: 'center', alignItems: 'center', minWidth: 76 },
  disabled: { opacity: 0.45 },
  text: { color: colors.onPrimary, fontSize: 17, fontWeight: '600' },
}))

/** Save / Done / Create: a white pill on the right of a sheet header, with a spinner while it works. */
export function SheetAction({ label, onPress, busy, disabled }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  const colors = useColors()
  const sheetAction = useSheetAction()
  return (
    <PressScale onPress={onPress} disabled={busy || disabled} style={[sheetAction.button, (disabled && !busy) && sheetAction.disabled]}
      accessibilityRole="button" accessibilityLabel={label} hitSlop={6}>
      {busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={sheetAction.text}>{label}</Text>}
    </PressScale>
  )
}
