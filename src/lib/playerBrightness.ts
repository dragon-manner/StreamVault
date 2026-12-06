/**
 * The player's brightness control — in every player: StreamVault's own
 * (PlayerControls), the embedded servers' bar, and the TV's (PlayerActivity).
 *
 * Two ways of doing it, picked by what the device allows:
 *   - The screen's own brightness, where the app may set it (the Android app
 *     on a phone or tablet registers it: app/src/native/brightness.ts). It's
 *     what Netflix's slider does there, and it costs nothing: the picture
 *     isn't touched. Given back to the system when the player closes.
 *   - The picture itself, anywhere else (the website, the desktop app): a CSS
 *     brightness filter on the video, from 50% (dimmer) to 150% (dark scenes
 *     lifted). Only while it isn't 100% — a filter on a video costs the GPU a
 *     pass, so at 100% there is none.
 *
 * Either way the level is kept for the session (the next episode keeps it),
 * not across launches: a film made brighter at night shouldn't greet
 * tomorrow's.
 */

export interface ScreenBrightnessControl {
  /** Set the screen's brightness, 0–1; null gives it back to the system. */
  set(level: number | null): void
  /** The screen's brightness now, 0–1, when it can be told. */
  current(): Promise<number | null>
}

let screenControl: ScreenBrightnessControl | null = null

/** The Android app registers the screen's brightness at startup. */
export function setScreenBrightnessControl(control: ScreenBrightnessControl | null): void {
  screenControl = control
}

export function screenBrightnessControl(): ScreenBrightnessControl | null {
  return screenControl
}

export const PICTURE_BRIGHTNESS = { min: 0.5, max: 1.5, step: 0.05 } as const
export const SCREEN_BRIGHTNESS = { min: 0.05, max: 1, step: 0.05 } as const

const SESSION_KEY = 'sv:player:brightness'

interface StoredBrightness {
  /** The picture's level (1 = as filmed). */
  picture: number
  /** The screen's level the viewer chose, or null for the system's. */
  screen: number | null
}

const DEFAULTS: StoredBrightness = { picture: 1, screen: null }

export function clampBrightness(value: number, range: { min: number; max: number }): number {
  if (!Number.isFinite(value)) return 1
  return Math.round(Math.min(range.max, Math.max(range.min, value)) * 100) / 100
}

export function readBrightness(): StoredBrightness {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return DEFAULTS
    const parsed = JSON.parse(raw) as Partial<StoredBrightness>
    return {
      picture: typeof parsed.picture === 'number' ? clampBrightness(parsed.picture, PICTURE_BRIGHTNESS) : 1,
      screen: typeof parsed.screen === 'number' ? clampBrightness(parsed.screen, SCREEN_BRIGHTNESS) : null,
    }
  } catch {
    return DEFAULTS
  }
}

const listeners = new Set<() => void>()

/** Told whenever any player changes the level, so every control on screen shows the same one. */
export function onBrightnessChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function storeBrightness(patch: Partial<StoredBrightness>): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ ...readBrightness(), ...patch }))
  } catch {
    // Not remembering it is fine.
  }
  listeners.forEach((listener) => listener())
}

/** The CSS filter for a picture level: none at 100%. */
export function pictureFilter(level: number): string {
  return Math.abs(level - 1) < 0.001 ? '' : `brightness(${level})`
}

export function brightnessPercent(level: number): string {
  return `${Math.round(level * 100)}%`
}
