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
import { App } from './App'
import { isMacDesktop, isTauri } from './lib/hub'
import { routeExternalLinks } from './lib/open'
import { installLabelledCopy } from './lib/copyChat'

if (isTauri()) document.documentElement.classList.add('tauri')
// The Mac app keeps macOS's own window buttons (tauri.macos.conf.json), so it draws no Windows ones.
if (isTauri() && isMacDesktop()) document.documentElement.classList.add('mac')
routeExternalLinks()
installLabelledCopy()

createRoot(document.getElementById('root')!).render(<App />)
