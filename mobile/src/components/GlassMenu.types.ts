import type { SFSymbol } from 'expo-symbols'

export type MenuItem = { id: string; label: string; icon: SFSymbol; destructive?: boolean; disabled?: boolean; onPress: () => void }
export type GlassMenuProps = { icon: SFSymbol; label: string; items: MenuItem[]; size?: number; iconSize?: number }
