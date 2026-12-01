/** iPhone haptics through the Taptic Engine. Same names as phoneHaptic() in the PC app's nativeActions.ts. */
import { Platform } from 'react-native'
import * as Haptics from 'expo-haptics'

export function haptic(kind: 'hold' | 'selection' | 'light' | 'success' = 'selection') {
  if (Platform.OS !== 'ios') return
  if (kind === 'hold') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft)
  else if (kind === 'light') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  else if (kind === 'success') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
  else void Haptics.selectionAsync()
}
