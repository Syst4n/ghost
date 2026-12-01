import type { SFSymbol } from 'expo-symbols'

export type GlassButtonProps = { onPress: () => void; label: string; size?: number } & ({ icon: SFSymbol; text?: never } | { text: string; icon?: never })
