import { connectAppearance } from './browserAppearance'

export const appearance = connectAppearance(window)
if (import.meta.hot) import.meta.hot.dispose(appearance.dispose)
