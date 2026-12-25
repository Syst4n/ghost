import './lib/webAppearance'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './styles/tokens.css'
import './styles/base.css'
import './styles/app.css'
import './styles/mobile.css'
import './styles/desktop.css'
import './styles/polish.css'
import './styles/quickAsk.css'
import './styles/pcPolish.css'
import './styles/approvals.css'
import './styles/island.css'
import './styles/work.css'
import { App } from './App'
import { CrashScreen } from './components/CrashScreen'
import { isMacDesktop, isTauri, isWindowsDesktop } from './lib/hub'
import { routeExternalLinks } from './lib/open'
import { installLabelledCopy } from './lib/copyChat'
import { installFocusRing } from './lib/focusRing'
import { installAppTips } from './lib/appTips'

if (isTauri()) document.documentElement.classList.add('tauri')
// The Mac app keeps macOS's own window buttons (tauri.macos.conf.json), so it draws no Windows ones.
if (isTauri() && isMacDesktop()) document.documentElement.classList.add('mac')
// Windows (the app and Edge): page switches skip the fade, see styles/desktop.css.
if (isWindowsDesktop()) document.documentElement.classList.add('windows')
routeExternalLinks()
installLabelledCopy()
installFocusRing()
installAppTips()

// The floating Ask box (quick_ask.rs, Mac and Windows) is a second window on the same page: it draws only the box.
const windowLabel = () =>
  isTauri() ? (window as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
    .__TAURI_INTERNALS__?.metadata?.currentWindow?.label : undefined
const isQuickAskWindow = () => windowLabel() === 'quick'

// The island at the top of the screen (island.rs, Mac) is a third window on the same page: it draws only the pill.
if (windowLabel() === 'island') {
  document.documentElement.classList.add('island-window')
  void import('./components/Island').then(({ Island }) => createRoot(document.getElementById('root')!).render(<Island />))
} else if (isQuickAskWindow()) {
  document.documentElement.classList.add('quick-ask-window')
  // Windows draws the box with its own Acrylic glass and smaller corners (quick_ask_windows.rs).
  if (isWindowsDesktop()) document.documentElement.classList.add('quick-ask-windows')
  void import('./components/QuickAsk').then(({ QuickAsk }) => createRoot(document.getElementById('root')!).render(<QuickAsk />))
} else {
  // The Windows app with Mica behind the window (src-tauri/src/win_glass.rs): the side columns let it show through.
  if (isTauri() && isWindowsDesktop()) {
    void import('@tauri-apps/api/core').then(({ invoke }) => invoke<boolean>('window_glass'))
      .then((on) => { if (on) document.documentElement.classList.add('win-glass') }).catch(() => {})
  }
  createRoot(document.getElementById('root')!).render(<CrashScreen><App /></CrashScreen>)
}
