import { setNativePlayer, type NativePlayRequest, type NativePlayResult } from '@/lib/nativePlayer'
import { deviceVideo, isAndroid, SvNative } from '@app/native/platform'

/**
 * Android — phones, tablets and TVs: Premium plays in Android's own player
 * (PlayerActivity), which decodes what the web view can't — see
 * src/lib/nativePlayer.ts. The desktop app keeps the page's player. Call
 * after detectTv(), which learns what the device's chip decodes.
 */
export function registerNativePlayer(): void {
  if (!isAndroid || !SvNative.playNative) return
  setNativePlayer({
    ...(deviceVideo ? { support: deviceVideo } : {}),
    play: (request: NativePlayRequest): Promise<NativePlayResult> => SvNative.playNative!(request),
  })
}
