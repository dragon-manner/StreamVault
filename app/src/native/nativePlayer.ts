import { setNativePlayer, type NativePlayRequest, type NativePlayResult } from '@/lib/nativePlayer'
import { saveGuestProgress, trackProgressSave, updateContinueWatching, type ContinueWatchingItem } from '@/lib/api'
import { deviceVideo, isTv, SvNative } from '@app/native/platform'

/**
 * What the page needs once the player is done: where the viewer came from,
 * and what to save the progress against. Kept by the Android side with the
 * player's answer (SvNativePlugin.takeNativeResult), because the page may be
 * rebuilt while the player plays: on a TV, Android may end the page's
 * renderer for a 4K film's memory (MainActivity), and the page that asked is
 * then gone.
 */
export interface NativePlaybackContext {
  /** The title's page, where the viewer lands after a rebuild. */
  returnTo: string
  item: Omit<ContinueWatchingItem, 'progress'>
}

let context: NativePlaybackContext | null = null

/** The player screen says what's playing (null when it goes). */
export function setNativePlaybackContext(next: NativePlaybackContext | null): void {
  context = next
}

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
    play: async (request: NativePlayRequest): Promise<NativePlayResult> => {
      const result = await SvNative.playNative!({ ...request, context: context ? JSON.stringify(context) : undefined })
      // This page got the answer: the copy kept for a rebuilt page goes
      void SvNative.takeNativeResult?.().catch(() => {})
      return result
    },
  })
}

/** The share of the film watched, as Continue Watching keeps it; null when too little to keep. */
export function progressOf(positionS: number, durationS: number, ended: boolean): number | null {
  if (ended) return 0.99
  if (!(durationS > 0) || positionS < 30) return null
  return Math.min(positionS / durationS, 0.99)
}

/**
 * The page was rebuilt while the player played: finish what the player's
 * answer was for — save where the film got to, and go back to the title.
 * Resolves to where to go, or null when there was nothing to finish.
 */
export async function finishNativePlayback(save: (item: ContinueWatchingItem) => Promise<void>): Promise<string | null> {
  if (!isTv || !SvNative.takeNativeResult) return null
  const { result } = await SvNative.takeNativeResult().catch(() => ({ result: undefined }))
  if (!result?.context) return null
  let kept: NativePlaybackContext
  try {
    kept = JSON.parse(result.context) as NativePlaybackContext
  } catch {
    return null
  }
  const progress = progressOf(result.positionS, result.durationS, result.ended)
  if (progress !== null) await save({ ...kept.item, progress }).catch(() => {})
  return typeof kept.returnTo === 'string' && kept.returnTo.startsWith('/') ? kept.returnTo : null
}

/** Save progress for the signed-in account, else on this device. */
export function progressSaver(isAuthenticated: boolean, getToken: () => Promise<string>): (item: ContinueWatchingItem) => Promise<void> {
  return (item) =>
    trackProgressSave(
      (async () => {
        if (isAuthenticated) await updateContinueWatching(await getToken(), item)
        else saveGuestProgress(item)
      })()
    )
}
