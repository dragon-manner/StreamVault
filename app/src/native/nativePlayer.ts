import { setNativePlayer, type NativePlayRequest, type NativePlayResult } from '@/lib/nativePlayer'
import { deviceVideo, isTv, SvNative } from '@app/native/platform'

/**
 * TV only: Premium plays in Android's own player (PlayerActivity), which a
 * TV's chip keeps up with — see src/lib/nativePlayer.ts. Phones, tablets and
 * the desktop app keep StreamVault's own player (its settings, subtitles,
 * release picker): the user wants that one there. Call after detectTv().
 */
export function registerNativePlayer(): void {
  if (!isTv || !SvNative.playNative) return
  setNativePlayer({
    ...(deviceVideo ? { support: deviceVideo } : {}),
    play: (request: NativePlayRequest): Promise<NativePlayResult> => SvNative.playNative!(request),
  })
}
