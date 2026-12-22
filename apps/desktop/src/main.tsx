import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './shared/ui/buttons.css'
import App from './App.tsx'
import { ErrorBoundary } from './shared/crash-recovery/ErrorBoundary'
import { InterfaceCrashScreen } from './shared/crash-recovery/InterfaceCrashScreen'
import { LanguageProvider } from './shared/i18n/LanguageProvider'
import { installButtonMousedownWorkaround } from './shared/button-mousedown-workaround'
import { installGlobalLogHandlers } from './shared/logging/logger'
import { installNativeTextUndo, isLinuxWebView } from './shared/native-text-undo'
import { installPointerFocus } from './shared/pointer-focus'
import { installBrowserFindSuppression } from './shared/suppress-browser-find'
import { startUsageEvents } from './shared/usage-events/track-usage'

installPointerFocus()
installButtonMousedownWorkaround()
installGlobalLogHandlers()
installBrowserFindSuppression()
if (isLinuxWebView()) installNativeTextUndo()

/**
 * Suppresses the WebView's native context menu (with items like "Reload" or
 * "Inspect") across the app, so it does not feel like an ordinary web page.
 * Where a right-click menu makes sense (folders, collections, tabs), the
 * components implement their own.
 */
document.addEventListener('contextmenu', (event) => {
  event.preventDefault()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary area="app" fallback={() => <LanguageProvider><InterfaceCrashScreen /></LanguageProvider>}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

void startUsageEvents()
