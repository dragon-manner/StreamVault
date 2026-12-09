import { Capacitor, registerPlugin } from '@capacitor/core'
import type { LocalStreamRequest, LocalStreamMedia } from '@/lib/localStream'
import { getSettings } from '@app/lib/settings'

/** A transfer the OS downloader (Android) or the desktop shell is running. */
export interface NativeTransfer {
  id: string
  status: 'pending' | 'running' | 'paused' | 'done' | 'failed'
  bytes: number
  total: number
  /** Why it failed or paused, when the downloader said. */
  reason?: string
}

/** The Android side: app/android/.../SvNativePlugin.java. */
interface SvNativePlugin {
  enqueue(options: { url: string; fileName: string; title: string; description?: string; wifiOnly?: boolean; folder?: 'media' | 'updates' }): Promise<{ id: string; path: string }>
  status(options: { ids: string[] }): Promise<{ items: NativeTransfer[] }>
  remove(options: { id?: string; path?: string }): Promise<void>
  /** A http://127.0.0.1 URL that serves a downloaded file with range requests (seeking). */
  serve(options: { path: string }): Promise<{ url: string }>
  openWith(options: { path: string; mimeType?: string }): Promise<void>
  installApk(options: { path: string }): Promise<{ needsPermission?: boolean }>
  setImmersive(options: { enabled: boolean }): Promise<void>
  freeSpace(): Promise<{ bytes: number }>
  /** What the device is (MainActivity.isTv), and which pictures its chip decodes. Missing on builds older than the TV app. */
  device?(): Promise<{ tv: boolean; hevc?: boolean; av1?: boolean }>
  /** Raise the on-screen keyboard for the focused field (a TV's remote doesn't always). */
  showKeyboard?(): Promise<void>
  /** The TV's click for OK (NavSounds.java). Missing on builds older than it. */
  navSound?(options: { kind: 'up' | 'down' | 'left' | 'right' | 'select' }): Promise<void>
  /** Why the app last closed on its own, once (Diagnostics.java); no report when nothing went wrong. Missing on older builds. */
  diagnostics?(): Promise<{ report?: string }>
  /** Play a Premium file in Android's own player (TV); answers where it got to (src/lib/nativePlayer.ts). */
  playNative?(request: import('@/lib/nativePlayer').NativePlayRequest & { context?: string }): Promise<import('@/lib/nativePlayer').NativePlayResult>
  /** The screen's brightness for the player (phones, tablets): 0–1, negative for the system's. Missing on older builds. */
  setBrightness?(options: { level: number }): Promise<void>
  getBrightness?(): Promise<{ level?: number }>
  /** The player's last answer with the context it was asked with, kept for a page rebuilt meanwhile; taking it clears it. */
  takeNativeResult?(): Promise<{ result?: { context: string; positionS: number; durationS: number; ended: boolean } }>
  /** Premium through the app (RdStreamServer.java): whether it can convert audio (it has ffmpeg). */
  rdCaps(): Promise<{ canConvert: boolean }>
  /** Start relaying a Real-Debrid file; its addresses on the phone's own server. */
  rdOpen(options: LocalStreamRequest): Promise<OpenedStream>
  /** A file opened ahead of Play (`preroll`) is being played: it loads ahead in full. Missing on builds older than it. */
  rdPlay?(options: { token: string }): Promise<void>
  /** What a file opened before its tracks were known holds (src/lib/premiumMedia). */
  rdConfigure?(options: { token: string } & LocalStreamMedia): Promise<void>
  rdClose(options: { token: string }): Promise<void>
}

/** A Real-Debrid file the shell relays (and converts): see src/lib/localStream.ts. */
export interface OpenedStream {
  token: string
  fileUrl: string
  convertUrl: string | null
}

/** The desktop side (Linux, Windows): app/electron/preload.cjs. */
export interface DesktopBridge {
  version: string
  /** Node's process.platform: 'linux' or 'win32'. Missing on shells from before the Windows app (all Linux). */
  platform?: string
  download(options: { url: string; fileName: string; title: string }): Promise<{ id: string; path: string }>
  status(ids: string[]): Promise<NativeTransfer[]>
  remove(options: { id?: string; path?: string }): Promise<void>
  serve(path: string): Promise<{ url: string }>
  openWith(path: string): Promise<void>
  showInFolder(path: string): Promise<void>
  openExternal(url: string): Promise<void>
  /**
   * Sign in through the system browser (Google refuses embedded browsers):
   * opens the Auth0 authorize URL there, and answers the site URL Auth0
   * returned to (?code=…&state=…), or null if it was cancelled or timed out.
   * Missing on shells older than it.
   */
  signIn?(authorizeUrl: string): Promise<string | null>
  cancelSignIn?(): Promise<void>
  setFullscreen(enabled: boolean): Promise<void>
  /** Fetch the newer AppImage / Windows installer (its parts joined in order, checked against sha256), install it, restart. */
  installUpdate(source: { urls: string[]; sha256?: string }): Promise<{ ok: boolean; reason?: string }>
  canSelfUpdate: boolean
  freeSpace(): Promise<{ bytes: number }>
  /** The window has no system frame — the app draws the title bar and its buttons. */
  frameless?: boolean
  /**
   * Minimize, maximize/restore (or leave full screen) or close the window, keep it above others ('pin' toggles,
   * 'unpin' clears), or just ask ('state'); answers its state after. Missing on shells older than the redesign.
   */
  windowControl?(action: WindowAction): Promise<WindowState | null>
  onWindowState?(callback: (state: WindowState) => void): () => void
  /** Keys the shell sees even while an embedded player's frame has focus (Escape). */
  onKey?(callback: (key: string) => void): () => void
  /** Premium through the app (electron/rdStream.cjs). Missing on shells older than it. */
  rdCaps?(): Promise<{ canConvert: boolean }>
  rdOpen?(request: LocalStreamRequest): Promise<OpenedStream>
  rdPlay?(token: string): Promise<void>
  /** What a file opened before its tracks were known holds (src/lib/premiumMedia). Missing on shells older than it. */
  rdConfigure?(token: string, media: LocalStreamMedia): Promise<void>
  rdClose?(token: string): Promise<void>
}

export type WindowAction = 'minimize' | 'maximize' | 'close' | 'pin' | 'unpin' | 'state'

export interface WindowState {
  maximized: boolean
  fullscreen: boolean
  /** Kept above other windows. Missing on shells older than it. */
  pinned?: boolean
}

declare global {
  interface Window {
    svDesktop?: DesktopBridge
  }
  const __APP_VERSION__: string
}

export const isAndroid = Capacitor.getPlatform() === 'android'
export const desktop: DesktopBridge | undefined = typeof window !== 'undefined' ? window.svDesktop : undefined
export const isDesktop = !!desktop
export const isWindows = desktop?.platform === 'win32'
export const isNativeApp = isAndroid || isDesktop
export const platformLabel = isAndroid ? 'Android' : isWindows ? 'Windows' : isDesktop ? 'Linux' : 'Web'
/** Like platformLabel, telling a TV from a phone — read after detectTv(). */
export function deviceLabel(): string {
  return isWebos ? 'LG webOS TV' : isTv ? 'Android TV' : platformLabel
}

export const SvNative = registerPlugin<SvNativePlugin>('SvNative')

/**
 * A TV (Android TV / Google TV): driven with a remote, seen from across the
 * room — see app/src/tv/. Settled by detectTv() before the app first renders,
 * so read it inside components and functions, never at a module's top level.
 */
export let isTv = false

/** LG webOS TV (the webos/ app): a TV with its own browser, set by detectTv() like isTv. */
export let isWebos = false

/**
 * Which pictures this Android device's chip decodes (SvNativePlugin.device):
 * what Android's own player can play (src/lib/nativePlayer). Null off Android,
 * or when the device didn't say. Settled by detectTv().
 */
export let deviceVideo: { hevc: boolean; av1: boolean } | null = null

/** Ask Android once at start. `localStorage['sv-tv'] = '1'` turns TV mode on anywhere (testing on a desktop). */
export async function detectTv(): Promise<boolean> {
  try {
    const forced = localStorage.getItem('sv-tv')
    if (forced === '1' || forced === '0') {
      isTv = forced === '1'
      return isTv
    }
  } catch {
    // No storage: ask the device
  }
  // LG webOS TV: its browser says "Web0S" (the webos/ app loads this build there)
  if (/Web0S|webOS/i.test(navigator.userAgent)) {
    document.documentElement.classList.add('sv-webos')
    isWebos = true
    isTv = true
    return true
  }
  if (!isAndroid) return false
  try {
    const answer = await Promise.race<{ tv: boolean; hevc?: boolean; av1?: boolean }>([
      SvNative.device?.() ?? Promise.resolve({ tv: false }),
      new Promise<{ tv: boolean; hevc?: boolean; av1?: boolean }>((resolve) => setTimeout(() => resolve({ tv: false }), 1500)),
    ])
    isTv = !!answer?.tv
    if (typeof answer?.hevc === 'boolean') deviceVideo = { hevc: answer.hevc, av1: !!answer.av1 }
  } catch {
    isTv = false
  }
  return isTv
}

export const APP_VERSION = __APP_VERSION__

/**
 * Whether a title's trailer plays by itself behind the headline: on a webOS TV, and on an Android
 * phone or tablet — unless Data Saver is on. Read at render time (isWebos is settled by detectTv()).
 */
export function trailerAutoplays(): boolean {
  if (isWebos) return true
  if (!isAndroid || isTv) return false
  return !(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
}

/** The site's address — also the origin both shells serve the app from. */
export const SITE_URL = 'https://stream-vault.site'

/** Open a URL outside the app: the system browser, or the app that handles it (magnet:). */
export async function openExternal(url: string): Promise<void> {
  if (desktop) return desktop.openExternal(url)
  if (isAndroid) {
    // A TV has no browser: the link goes to the viewer's phone as a QR code
    if (isTv && /^https?:/i.test(url)) {
      const { openOnPhone } = await import('@app/tv/TvOpenOnPhone')
      openOnPhone(url)
      return
    }
    // http(s) in a Custom Tab; anything else (magnet:) is an intent the WebView hands to Android
    if (/^https?:/i.test(url)) {
      const { Browser } = await import('@capacitor/browser')
      return Browser.open({ url, toolbarColor: '#0a0a0c' })
    }
    window.location.href = url
    return
  }
  window.open(url, '_blank', 'noopener')
}

/**
 * Android: full screen and sideways for playback, back to normal after.
 * Desktop: the player opens in the window as it is — it can still be moved,
 * resized, snapped beside another window or minimized — unless the viewer
 * asked for full screen (settings); leaving the player leaves full screen
 * and lets go of "keep on top".
 */
export async function setPlaybackMode(enabled: boolean): Promise<void> {
  try {
    if (isAndroid) await SvNative.setImmersive({ enabled })
    else if (desktop) {
      if (!enabled) {
        await desktop.setFullscreen(false)
        await desktop.windowControl?.('unpin')
      } else if (getSettings().playerFullscreen) await desktop.setFullscreen(true)
    }
  } catch {
    // Not fatal: the player still fills the window
  }
}
