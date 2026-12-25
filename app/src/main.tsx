import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { queryClient } from '@/lib/queryClient'
import { AppAuthProvider } from '@app/auth/AppAuthProvider'
import { App } from '@app/App'
import { registerPremiumStreams } from '@app/native/premiumStreams'
import { markAppRequests } from '@app/native/clientHeader'
import { markRunningInApp } from '@/lib/premiumPromo'
import { detectTv, isAndroid, isDesktop } from '@app/native/platform'
import { startTvMode } from '@app/tv/tvRemote'
import { registerNativePlayer } from '@app/native/nativePlayer'
import { registerScreenBrightness } from '@app/native/brightness'
import { fitTabletLayout } from '@app/native/tabletLayout'
import { batchCatalogRequests } from '@app/lib/catalogRequests'
import { persistRowCache, restoreRowCache } from '@app/lib/rowCache'
import './app.css'

markAppRequests()
batchCatalogRequests()
// Home opens on last launch's catalog rows while fresh ones load (lib/rowCache)
restoreRowCache(queryClient)
persistRowCache(queryClient)
// Premium free for everyone (the admin's free period) is the app's: shared code asks isRunningInApp
markRunningInApp()
// Per-platform styling hooks: Android's WebView gets solid bars instead of live blur (app.css)
document.documentElement.classList.add(isAndroid ? 'sv-android' : isDesktop ? 'sv-desktop' : 'sv-web')
registerPremiumStreams()
// A TV (Android TV / Google TV) gets the remote-driven, big-screen app: settled before the first render
if (await detectTv()) startTvMode()
// A tablet in landscape gets the wide layout
fitTabletLayout()
// A TV: Premium plays in Android's own player (phones and tablets keep StreamVault's)
registerNativePlayer()
// Phones and tablets: the players' brightness slider is the screen's own
registerScreenBrightness()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppAuthProvider>
          <App />
          <Toaster
            theme="dark"
            position="top-center"
            offset="calc(var(--sat) + 12px)"
            toastOptions={{ className: 'sv-toast' }}
          />
        </AppAuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>
)
