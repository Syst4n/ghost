import type { SFSymbol } from 'expo-symbols'

export type MenuItem = { id: string; label: string; icon: SFSymbol; destructive?: boolean; disabled?: boolean; onPress: () => void }
/** `plain`: just the icon, no glass circle (the message box's + button, Owner 8 Dec 2026). */
export type GlassMenuProps = { icon: SFSymbol; label: string; items: MenuItem[]; size?: number; iconSize?: number; plain?: boolean }
