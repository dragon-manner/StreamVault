import { useCallback, useEffect, useRef, useState } from 'react'
import {
  PICTURE_BRIGHTNESS,
  SCREEN_BRIGHTNESS,
  clampBrightness,
  onBrightnessChange,
  pictureFilter,
  readBrightness,
  screenBrightnessControl,
  storeBrightness,
} from '@/lib/playerBrightness'

export interface PlayerBrightness {
  /** The screen's own brightness (the Android app), or the picture's (a filter). */
  mode: 'screen' | 'picture'
  level: number
  range: { min: number; max: number; step: number }
  /** Untouched: the system's screen brightness, or the picture as filmed. */
  isDefault: boolean
  set: (level: number) => void
  reset: () => void
}

/** Players open right now: the screen goes back to the system once the last one has closed. */
let openPlayers = 0

/**
 * Brightness for one player (lib/playerBrightness): `target` is the element
 * the picture filter goes on — the <video>, or an embedded server's frame.
 * Every instance shows the same level (lib/playerBrightness tells them of
 * a change); `target` null leaves the picture alone (another player is up).
 */
export function usePlayerBrightness(target: HTMLElement | null): PlayerBrightness {
  const control = screenBrightnessControl()
  const mode = control ? 'screen' : 'picture'
  const [stored] = useState(readBrightness)
  const [level, setLevel] = useState<number>(() => (control ? (stored.screen ?? 0.5) : stored.picture))
  const [isDefault, setIsDefault] = useState(() => (control ? stored.screen === null : stored.picture === 1))
  const frame = useRef(0)
  const pending = useRef<number | null>(null)

  // The screen: what the viewer chose earlier this session, else the system's level, shown as it is
  useEffect(() => {
    if (!control) return
    openPlayers++
    let live = true
    if (stored.screen !== null) control.set(stored.screen)
    else
      void control.current().then((now) => {
        if (live && now !== null) setLevel(clampBrightness(now, SCREEN_BRIGHTNESS))
      })
    return () => {
      live = false
      openPlayers--
      // The next episode's player mounts right after: no flash back to the system's level between them
      setTimeout(() => {
        if (openPlayers === 0) control.set(null)
      }, 400)
    }
  }, [control, stored.screen])

  // The picture: a filter only while it isn't 100%
  useEffect(() => {
    if (control || !target) return
    target.style.filter = pictureFilter(level)
    return () => {
      target.style.filter = ''
    }
  }, [control, target, level])

  // Another player's control changed it (Premium's settings, the bar over an embed): show the same
  useEffect(
    () =>
      onBrightnessChange(() => {
        const now = readBrightness()
        if (!control) {
          setLevel(now.picture)
          setIsDefault(now.picture === 1)
        } else if (now.screen !== null) {
          setLevel(now.screen)
          setIsDefault(false)
        } else setIsDefault(true)
      }),
    [control]
  )

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  const set = useCallback(
    (next: number) => {
      const value = clampBrightness(next, control ? SCREEN_BRIGHTNESS : PICTURE_BRIGHTNESS)
      setLevel(value)
      setIsDefault(!control && value === 1)
      if (!control) {
        storeBrightness({ picture: value })
        return
      }
      storeBrightness({ screen: value })
      // A drag sends many: the screen is set once a frame
      pending.current = value
      if (!frame.current)
        frame.current = requestAnimationFrame(() => {
          frame.current = 0
          if (pending.current !== null) control.set(pending.current)
        })
    },
    [control]
  )

  const reset = useCallback(() => {
    if (control) {
      storeBrightness({ screen: null })
      control.set(null)
      setIsDefault(true)
      void control.current().then((now) => {
        if (now !== null) setLevel(clampBrightness(now, SCREEN_BRIGHTNESS))
      })
      return
    }
    storeBrightness({ picture: 1 })
    setLevel(1)
    setIsDefault(true)
  }, [control])

  return { mode, level, range: control ? SCREEN_BRIGHTNESS : PICTURE_BRIGHTNESS, isDefault, set, reset }
}
