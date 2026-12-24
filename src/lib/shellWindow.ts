/**
 * The desktop app's own window (app/electron/preload.cjs), when the page runs
 * in it — null on the website and on Android.
 *
 * In it, full screen is the window's, not an element's. An element's full
 * screen ends when the element is replaced (a file that failed, the next
 * episode), and hides everything outside that element — the server list
 * among them.
 */

import { useEffect } from 'react'

export interface ShellWindow {
  frameless?: boolean
  setFullscreen: (enabled: boolean) => Promise<void>
  windowControl?: (action: 'state') => Promise<{ fullscreen: boolean } | null>
  onWindowState?: (callback: (state: { fullscreen: boolean }) => void) => () => void
}

export function shellWindow(): ShellWindow | null {
  if (typeof window === 'undefined') return null
  const shell = (window as unknown as { svDesktop?: ShellWindow }).svDesktop
  return shell?.frameless ? shell : null
}

/**
 * Leaves the app window's full screen while `when` holds — for the screens
 * that say a film can't play, where the window has to be movable and
 * closable again (its title bar only shows outside full screen).
 */
export function useLeaveFullscreenWhen(when: boolean): void {
  useEffect(() => {
    if (when) void shellWindow()?.setFullscreen(false)
  }, [when])
}
