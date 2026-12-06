import { create } from 'zustand'

/** In-app yes/no and type-to-confirm questions. The browser's window.confirm and window.prompt do nothing in the
 *  Mac app's webview (they return at once), so every "Are you sure?" goes through this instead (6 Dec 2026). */
export type Ask = {
  message: string
  confirm: string
  danger?: boolean
  /** The person must type this exactly before the button works (deleting a bot). */
  typed?: string
  resolve: (answer: boolean) => void
}

export const useAsk = create<{ current: Ask | null }>(() => ({ current: null }))

export function ask(message: string, options: { confirm?: string; danger?: boolean; typed?: string } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    useAsk.getState().current?.resolve(false)
    useAsk.setState({ current: { message, confirm: options.confirm ?? 'OK', danger: options.danger, typed: options.typed, resolve } })
  })
}

export function answer(yes: boolean) {
  const current = useAsk.getState().current
  useAsk.setState({ current: null })
  current?.resolve(yes)
}
