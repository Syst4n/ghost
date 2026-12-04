import { appearanceKey, preferenceOf, resolveAppearance, type AppearancePreference } from './appearance'

export function connectAppearance(win: Window) {
  const media = win.matchMedia('(prefers-color-scheme: light)')
  const listeners = new Set<() => void>()
  let choice = preferenceOf(null)
  try { choice = preferenceOf(win.localStorage.getItem(appearanceKey)) } catch { /* session only */ }

  function apply() {
    const theme = resolveAppearance(choice, media.matches ? 'light' : 'dark')
    const root = win.document.documentElement
    if (root.dataset.theme && root.dataset.theme !== theme) {
      // Every surface changes in the same frame: without this each one faded at its own speed (4 Dec 2026).
      root.dataset.themeSwitching = ''
      root.dataset.theme = theme
      void root.offsetWidth
      const done = () => { delete root.dataset.themeSwitching }
      // two frames when the tab is on screen; the timer covers a hidden tab, where no frames come
      win.requestAnimationFrame?.(() => win.requestAnimationFrame(done))
      if (win.setTimeout) win.setTimeout(done, 250)
      else done()
    }
    root.dataset.theme = theme
    const meta = win.document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (meta) meta.content = theme === 'light' ? '#ffffff' : '#121212'
  }

  function update(next: AppearancePreference) {
    choice = next
    apply()
    listeners.forEach(notify => notify())
  }

  function sync(event: StorageEvent) {
    if (event.key === appearanceKey || event.key === null) update(preferenceOf(event.newValue))
  }

  apply()
  media.addEventListener('change', apply)
  win.addEventListener('storage', sync)
  return {
    get: () => choice,
    set(next: AppearancePreference) {
      try { win.localStorage.setItem(appearanceKey, next) } catch { /* session only */ }
      update(next)
    },
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => { listeners.delete(notify) }
    },
    dispose() {
      media.removeEventListener('change', apply)
      win.removeEventListener('storage', sync)
    },
  }
}
