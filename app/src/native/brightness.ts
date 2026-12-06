import { setScreenBrightnessControl } from '@/lib/playerBrightness'
import { isAndroid, isTv, SvNative } from '@app/native/platform'

/**
 * Phones and tablets: the players' brightness slider sets the screen's own
 * brightness, as Netflix's does (src/lib/playerBrightness.ts) — free, where
 * a filter on the picture costs the GPU. Not on a TV (Android's player has
 * its own, PlayerActivity), nor on a computer (there the picture is
 * brightened instead).
 */
export function registerScreenBrightness(): void {
  if (!isAndroid || isTv || !SvNative.setBrightness || !SvNative.getBrightness) return
  setScreenBrightnessControl({
    set: (level) => void SvNative.setBrightness!({ level: level ?? -1 }).catch(() => {}),
    current: () =>
      SvNative.getBrightness!()
        .then((r) => (typeof r.level === 'number' ? r.level : null))
        .catch(() => null),
  })
}
