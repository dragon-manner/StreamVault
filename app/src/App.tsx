import { Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { useAuth0 } from '@auth0/auth0-react'
import { useQueryClient } from '@tanstack/react-query'
import { LazyMotion, MotionConfig } from 'framer-motion'
import { toast } from 'sonner'
import { FavoritesProvider } from '@/context/FavoritesContext'
import { DislikesProvider } from '@/context/DislikesContext'
import { AccountSync } from '@/components/layout/AccountSync'
import { desktop, isAndroid, isDesktop, isTv, SvNative } from '@app/native/platform'
import { useSettings } from '@app/lib/settings'
import { lazyScreen } from '@app/lib/lazyScreen'
import { useScreenTransition, type Shown } from '@app/lib/screenTransition'
import { TitleBar } from '@app/components/shell/TitleBar'
import { TabBar } from '@app/components/shell/TabBar'
import { WindowStrip, useFramelessClass } from '@app/components/shell/WindowControls'
import { UpdatePrompt } from '@app/components/UpdatePrompt'
import { PromoNotice } from '@app/components/PromoNotice'
import { Welcome } from '@app/screens/Welcome'
import { HomeScreen } from '@app/screens/HomeScreen'
import { HoverPreviewLayer } from '@app/components/HoverPreview'
import { TvOpenOnPhoneLayer } from '@app/tv/TvOpenOnPhone'
import { focusOn, focusScreen, isNavigable, markFocus, restoreFocus, type FocusMark } from '@app/tv/tvRemote'
import { finishNativePlayback, progressSaver } from '@app/native/nativePlayer'
import { isSurpriseOpen, subscribeSurprise } from '@app/lib/surprise'

/** The screens past Home, loaded on first use — and fetched in the background right after start, so none opens blank. */
/** Motion's engine after the first screen (lib/motionFeatures): components are `m.*` and animate once it's in. */
const loadMotionFeatures = () => import('@app/lib/motionFeatures').then((mod) => mod.default)

const screens = {
  title: () => import('@app/screens/TitleScreen').then((m) => ({ default: m.TitleScreen })),
  player: () => import('@app/screens/PlayerScreen').then((m) => ({ default: m.PlayerScreen })),
  offline: () => import('@app/screens/OfflinePlayerScreen').then((m) => ({ default: m.OfflinePlayerScreen })),
  search: () => import('@app/screens/SearchScreen').then((m) => ({ default: m.SearchScreen })),
  downloads: () => import('@app/screens/DownloadsScreen').then((m) => ({ default: m.DownloadsScreen })),
  profile: () => import('@app/screens/ProfileScreen').then((m) => ({ default: m.ProfileScreen })),
  myList: () => import('@app/screens/MyListScreen').then((m) => ({ default: m.MyListScreen })),
  premium: () => import('@app/screens/PremiumScreen').then((m) => ({ default: m.PremiumScreen })),
  admin: () => import('@app/screens/AdminScreen').then((m) => ({ default: m.AdminScreen })),
  f1: () => import('@app/screens/F1Screen').then((m) => ({ default: m.F1Screen })),
  f1Race: () => import('@app/screens/F1RaceScreen').then((m) => ({ default: m.F1RaceScreen })),
  f1Player: () => import('@app/screens/F1PlayerScreen').then((m) => ({ default: m.F1PlayerScreen })),
  person: () => import('@app/screens/PersonScreen').then((m) => ({ default: m.PersonScreen })),
  collection: () => import('@app/screens/CollectionScreen').then((m) => ({ default: m.CollectionScreen })),
  browse: () => import('@app/screens/BrowseScreen').then((m) => ({ default: m.BrowseScreen })),
  library: () => import('@app/screens/LibraryScreen').then((m) => ({ default: m.LibraryScreen })),
  libraryTitle: () => import('@app/screens/LibraryTitleScreen').then((m) => ({ default: m.LibraryTitleScreen })),
  libraryPlayer: () => import('@app/screens/LibraryPlayerScreen').then((m) => ({ default: m.LibraryPlayerScreen })),
  tvSignIn: () => import('@app/tv/TvSignInScreen').then((m) => ({ default: m.TvSignInScreen })),
  surprise: () => import('@app/components/SurpriseSheet').then((m) => ({ default: m.SurpriseSheet })),
}
const TitleScreen = lazyScreen(screens.title)
const PlayerScreen = lazyScreen(screens.player)
const OfflinePlayerScreen = lazyScreen(screens.offline)
const SearchScreen = lazyScreen(screens.search)
const DownloadsScreen = lazyScreen(screens.downloads)
const ProfileScreen = lazyScreen(screens.profile)
const MyListScreen = lazyScreen(screens.myList)
const PremiumScreen = lazyScreen(screens.premium)
const AdminScreen = lazyScreen(screens.admin)
const F1Screen = lazyScreen(screens.f1)
const F1RaceScreen = lazyScreen(screens.f1Race)
const F1PlayerScreen = lazyScreen(screens.f1Player)
const PersonScreen = lazyScreen(screens.person)
const CollectionScreen = lazyScreen(screens.collection)
const BrowseScreen = lazyScreen(screens.browse)
const LibraryScreen = lazyScreen(screens.library)
const LibraryTitleScreen = lazyScreen(screens.libraryTitle)
const LibraryPlayerScreen = lazyScreen(screens.libraryPlayer)
const TvSignInScreen = lazyScreen(screens.tvSignIn)
const SurpriseSheet = lazyScreen(screens.surprise)
const LAZY_SCREENS = [TitleScreen, PlayerScreen, OfflinePlayerScreen, SearchScreen, DownloadsScreen, ProfileScreen, MyListScreen, PremiumScreen, AdminScreen, F1Screen, F1RaceScreen, F1PlayerScreen, PersonScreen, CollectionScreen, BrowseScreen, LibraryScreen, LibraryTitleScreen, LibraryPlayerScreen, TvSignInScreen, SurpriseSheet]

/** Screens that own the whole display — no bars. */
const FULLSCREEN = /^\/(watch|offline)\//
const isFullscreen = (path: string) => FULLSCREEN.test(path)

/**
 * How much the app moves. A TV never animates for show; on a computer the
 * app's own Reduce motion setting decides (the desktop shell no longer
 * follows the system's — electron/main.cjs), its CSS half as
 * html.sv-reduce-motion (app.css); elsewhere the device's setting.
 */
function useMotionPreference(reduceMotion: boolean): 'always' | 'user' {
  const reduce = isDesktop && reduceMotion
  useEffect(() => {
    document.documentElement.classList.toggle('sv-reduce-motion', reduce)
  }, [reduce])
  return isTv || reduce ? 'always' : 'user'
}

export function App() {
  const settings = useSettings()
  // The screen drawn: the router's, a moment later while one fades into the next
  const shown = useScreenTransition(useLocation(), useNavigationType(), isFullscreen)
  const { location } = shown
  useAndroidBackButton()
  useTvFocus(settings.acceptedTerms)
  useTvCrashReport()
  useTvPlaybackRecovery()
  useEscapeBridge()
  useScrollMemory(shown)
  useHoverShield()
  useFramelessClass()
  usePreloadScreens()
  const motion = useMotionPreference(settings.reduceMotion)

  if (!settings.acceptedTerms) {
    return (
      <LazyMotion features={loadMotionFeatures}>
      <MotionConfig reducedMotion={motion}>
        <Welcome />
        {/* First launch has no top bar at any width: the window still has to move and close */}
        <WindowStrip always />
      </MotionConfig>
      </LazyMotion>
    )
  }

  const fullscreen = isFullscreen(location.pathname)
  return (
    <LazyMotion features={loadMotionFeatures}>
      <MotionConfig reducedMotion={motion}>
      <FavoritesProvider>
        <DislikesProvider>
          <AccountSync />
          <UserSwitchGuard />
          {!fullscreen && <TitleBar />}
          {!isTv && <HoverPreviewLayer />}
          {isTv && <TvOpenOnPhoneLayer />}
          {/* A narrow (snapped, split-screen) desktop window: a slim title bar instead — the players carry their own */}
          {!fullscreen && <WindowStrip />}
          <main className="relative z-10 min-h-[100dvh] text-foreground">
            <Suspense fallback={<div data-screen-loading className="min-h-[100dvh]" />}>
              <Routes location={location}>
                <Route path="/" element={<HomeScreen mode="home" />} />
                <Route path="/movies" element={<HomeScreen mode="movie" />} />
                <Route path="/tv" element={<HomeScreen mode="tv" />} />
                <Route path="/anime" element={<HomeScreen mode="anime" />} />
                <Route path="/documentaries" element={<HomeScreen mode="documentary" />} />
                <Route path="/search" element={<SearchScreen />} />
                <Route path="/downloads" element={<DownloadsScreen />} />
                <Route path="/me" element={<ProfileScreen />} />
                <Route path="/my-list" element={<MyListScreen />} />
                <Route path="/premium" element={<PremiumScreen />} />
                <Route path="/admin" element={<AdminScreen />} />
                <Route path="/title/:type/:id" element={<TitleScreen />} />
                <Route path="/person/:id" element={<PersonScreen />} />
                <Route path="/collection/:id" element={<CollectionScreen />} />
                <Route path="/browse/:slug" element={<BrowseScreen />} />
                <Route path="/library" element={<LibraryScreen />} />
                <Route path="/library/:source/:id" element={<LibraryTitleScreen />} />
                <Route path="/watch/library/:source/:id" element={<LibraryPlayerScreen />} />
                <Route path="/watch/:type/:id" element={<PlayerScreen />} />
                <Route path="/f1" element={<F1Screen />} />
                <Route path="/f1/:year/:round" element={<F1RaceScreen />} />
                <Route path="/watch/f1/:year/:round/:session" element={<F1PlayerScreen />} />
                <Route path="/offline/:id" element={<OfflinePlayerScreen />} />
                <Route path="/tv-signin" element={<TvSignInScreen />} />
                {/* The site's player links here to sign in */}
                <Route path="/login" element={<Navigate to={isTv ? '/tv-signin' : '/me'} replace />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </main>
          {!fullscreen && <TabBar />}
          {!fullscreen && <UpdatePrompt />}
          {!fullscreen && <PromoNotice />}
          {!fullscreen && <SurpriseLayer />}
        </DislikesProvider>
      </FavoritesProvider>
    </MotionConfig>
      </LazyMotion>
  )
}

/** "Surprise me" (openSurprise() from the top bar or the phone's header): mounted from its first opening on, so it can animate away */
function SurpriseLayer() {
  const open = useSyncExternalStore(subscribeSurprise, isSurpriseOpen)
  const [used, setUsed] = useState(false)
  useEffect(() => {
    if (open) setUsed(true)
  }, [open])
  if (!open && !used) return null
  return (
    <Suspense fallback={null}>
      <SurpriseSheet open={open} />
    </Suspense>
  )
}

/** Fetch every screen's code once the app has settled, so moving around never waits on a chunk. */
function usePreloadScreens() {
  useEffect(() => {
    const run = () => {
      LAZY_SCREENS.forEach((screen) => void screen.preload().catch(() => {}))
      // The Premium player itself (PremiumPane loads it lazily): ready before the first Play
      void import('@/components/player/DebridPlayerPane').catch(() => {})
    }
    const idle = window.requestIdleCallback ? window.requestIdleCallback(run, { timeout: 2500 }) : window.setTimeout(run, 1200)
    return () => (window.cancelIdleCallback ? window.cancelIdleCallback(idle) : window.clearTimeout(idle))
  }, [])
}

/**
 * New screens open at the top; going back returns to where you were on the
 * previous one, once its content is tall enough to scroll there.
 */
function useScrollMemory({ location, type }: Shown) {
  const positions = useRef(new Map<string, number>())
  const currentKey = useRef(location.key)
  const lastPath = useRef(location.pathname)

  useEffect(() => {
    // Once a frame, not on every scroll event: reading scrollY while the page
    // glides forced a layout each time (a TV box fell behind on it)
    let frame = 0
    const record = () => {
      frame = 0
      positions.current.set(currentKey.current, window.scrollY)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(record)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [])

  useLayoutEffect(() => {
    currentKey.current = location.key
    const samePage = lastPath.current === location.pathname
    lastPath.current = location.pathname
    if (type !== 'POP') {
      if (!samePage) window.scrollTo(0, 0)
      return
    }
    const target = positions.current.get(location.key) ?? 0
    let tries = 0
    let frame = 0
    const restore = () => {
      const room = document.documentElement.scrollHeight - window.innerHeight
      window.scrollTo(0, Math.min(target, room))
      if (room < target && tries++ < 90) frame = requestAnimationFrame(restore)
    }
    restore()
    return () => cancelAnimationFrame(frame)
  }, [location.key, location.pathname, type])
}

/**
 * With a mouse, the page scrolls under a pointer that stays put: every card
 * passing beneath it would start its hover (the lift, the preview's timer)
 * and end it a moment later — a restyle and a repaint for each, mid-scroll.
 * While the page moves, nothing under the pointer reacts (html.sv-scrolling,
 * app.css); a moment after it stops, hover is back. The website does the same.
 */
function useHoverShield() {
  useEffect(() => {
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return
    const root = document.documentElement
    let timer = 0
    const onScroll = () => {
      if (!timer) root.classList.add('sv-scrolling')
      else clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = 0
        root.classList.remove('sv-scrolling')
      }, 160)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      clearTimeout(timer)
      root.classList.remove('sv-scrolling')
    }
  }, [])
}

/**
 * Linux: while an embedded player's frame has focus it swallows the keyboard,
 * so the shell forwards Escape and the app replays it here — sheets close and
 * the player's controls come back as if the frame weren't there.
 */
function useEscapeBridge() {
  useEffect(
    () =>
      desktop?.onKey?.((key) => {
        if (key !== 'Escape' || document.activeElement?.tagName !== 'IFRAME') return
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      }),
    []
  )
  // Escape leaves full screen (the shell does too; asking twice is harmless)
  useEffect(() => {
    if (!desktop) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void desktop?.setFullscreen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}

/** Another account signed in: nothing of the previous one's may show. */
function UserSwitchGuard() {
  const { user } = useAuth0()
  const queryClient = useQueryClient()
  const previous = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (previous.current !== undefined && previous.current !== user?.sub) queryClient.clear()
    previous.current = user?.sub
  }, [user?.sub, queryClient])
  return null
}

/**
 * Android's back gesture: back through the app's own history, and from a tab
 * root to Home, then out of the app — what every Android app does.
 */
function useAndroidBackButton() {
  const navigate = useNavigate()
  const location = useLocation()
  const pathRef = useRef(location.pathname)
  pathRef.current = location.pathname

  useEffect(() => {
    if (!isAndroid) return
    let remove: (() => void) | undefined
    void import('@capacitor/app').then(async ({ App }) => {
      const handle = await App.addListener('backButton', () => {
        // An open sheet or dialog closes first (they listen for Escape)
        const open = document.querySelector('[data-sheet-open="true"], [role="dialog"]')
        if (open) {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          return
        }
        const path = pathRef.current
        if (isTv && tvBack(path)) return
        if (path === '/') {
          void App.minimizeApp()
          return
        }
        const historyIndex = (window.history.state as { idx?: number } | null)?.idx ?? 0
        if (historyIndex > 0) navigate(-1)
        else navigate('/', { replace: true })
      })
      remove = () => void handle.remove()
    })
    return () => remove?.()
  }, [navigate])
}

/**
 * TV: when the app closed on its own last time (a crash, Android ending it
 * for memory), say why — there's no log to read on a TV, and the viewer can
 * pass the line on (app/android/.../Diagnostics.java). Once per occurrence.
 */
function useTvCrashReport() {
  useEffect(() => {
    if (!isTv || !SvNative.diagnostics) return
    const timer = setTimeout(() => {
      void SvNative.diagnostics?.()
        .then(({ report }) => {
          if (report) toast('StreamVault ran into a problem last time', { description: report, duration: 15_000 })
        })
        .catch(() => {})
    }, 2500)
    return () => clearTimeout(timer)
  }, [])
}

/**
 * TV: the page was rebuilt while Android's player played (its renderer ended
 * for a 4K film's memory — MainActivity): save where the film got to and go
 * back to the title, as the page that started it would have.
 */
function useTvPlaybackRecovery() {
  const { isAuthenticated, isLoading, getAccessTokenSilently } = useAuth0()
  const navigate = useNavigate()
  const done = useRef(false)
  useEffect(() => {
    if (!isTv || isLoading || done.current) return
    done.current = true
    void finishNativePlayback(progressSaver(isAuthenticated, () => getAccessTokenSilently())).then((returnTo) => {
      if (returnTo) navigate(returnTo)
    })
  }, [isLoading, isAuthenticated, getAccessTokenSilently, navigate])
}

/** The tabs of the top bar: Back from one of them goes Home. */
const TV_ROOTS = ['/', '/movies', '/tv', '/anime', '/documentaries', '/library', '/f1', '/my-list']

/**
 * The remote's Back, before the usual: out of an embed's frame back to our
 * bar over it; from deep down a tab, back to its top first — then on out.
 * True when it handled the press.
 */
function tvBack(path: string): boolean {
  const player = document.querySelector<HTMLElement>('.app-player')
  if (player && document.activeElement?.tagName === 'IFRAME') {
    // The embed has the remote: bring our bar back (the player shows it on Escape) and take the focus
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    ;(document.activeElement as HTMLElement).blur()
    requestAnimationFrame(() => {
      const first = Array.from(player.querySelectorAll<HTMLElement>('button')).find(isNavigable)
      if (first) first.focus()
    })
    return true
  }
  if (!player && TV_ROOTS.includes(path) && window.scrollY > 40) {
    window.scrollTo({ top: 0, behavior: 'auto' })
    const play = document.querySelector<HTMLElement>('main [data-tv-autofocus]')
    const first = play && isNavigable(play) ? play : Array.from(document.querySelectorAll<HTMLElement>('main a[href], main button')).find(isNavigable)
    if (first) focusOn(first)
    return true
  }
  return false
}

/**
 * TV: every screen opens with something focused (the remote needs a place to
 * start), and going back lands on the card or button it left from.
 */
function useTvFocus(started: boolean) {
  const location = useLocation()
  const type = useNavigationType()
  const marks = useRef(new Map<string, FocusMark>())
  const keyRef = useRef(location.key)
  keyRef.current = location.key

  useEffect(() => {
    if (!isTv) return
    const remember = () => {
      const mark = markFocus()
      if (mark) marks.current.set(keyRef.current, mark)
    }
    document.addEventListener('focusin', remember)
    return () => document.removeEventListener('focusin', remember)
  }, [])

  // A notice or sheet closed and took the focus with it: the screen under it gets it back.
  // Not in a player, which opens with nothing chosen on purpose
  useEffect(() => {
    if (!isTv) return
    let timer = 0
    let stop: (() => void) | undefined
    const onOut = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (document.activeElement !== document.body || document.querySelector('.app-player')) return
        stop?.()
        stop = focusScreen()
      }, 350)
    }
    document.addEventListener('focusout', onOut)
    return () => {
      document.removeEventListener('focusout', onOut)
      clearTimeout(timer)
      stop?.()
    }
  }, [])

  useEffect(() => {
    if (!isTv) return
    // The previous screen's control is gone; start this one fresh
    if (document.activeElement && document.activeElement !== document.body && !document.activeElement.isConnected) (document.activeElement as HTMLElement).blur()
    const mark = type === 'POP' ? marks.current.get(location.key) : undefined
    return mark ? restoreFocus(mark) : focusScreen()
    // `started`: past the welcome screen, Home needs its focus too
  }, [location.key, type, started])
}
