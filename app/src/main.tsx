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
import { isTauri } from './lib/hub'
import { routeExternalLinks } from './lib/open'

if (isTauri()) document.documentElement.classList.add('tauri')
routeExternalLinks()

createRoot(document.getElementById('root')!).render(<App />)
