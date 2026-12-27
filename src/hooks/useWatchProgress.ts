import { useCallback, useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CONTINUE_WATCHING_KEY, useWatchingAccount } from '@/hooks/useWatching'
import { nextEpisode, type SeasonSummary } from '@/lib/episodeNavigation'
import { DONE, STARTED_S, watchedFraction, type WatchClock } from '@/lib/watchClock'
import { FINISHED, rememberedItem, saveWatching, type WatchingTitle } from '@/lib/watching'
import type { PlayerPosition } from '@/lib/playerReport'

/** While it plays, the place is kept this often. */
const SAVE_EVERY_MS = 60_000

interface Playing {
  media: WatchingTitle
  kind: 'movie' | 'tv'
  season: number
  episode: number
  seasons: readonly SeasonSummary[]
  episodeCount: number
  server: string
  /** Minutes, when known. */
  runtime?: number
  isPlaying: boolean
}

/**
 * Keeps the viewer's place while something plays: half a minute in, every
 * minute after, and on every way out — the back button, the browser's Back, a
 * closed tab, a phone switched to another app, another server. The player's own
 * position is used when it reports one (`report`).
 */
export function useWatchProgress(playing: Playing): { report: (at: PlayerPosition) => void } {
  const account = useWatchingAccount()
  const queryClient = useQueryClient()
  const now = useRef({ playing, account })
  now.current = { playing, account }
  const clock = useRef<WatchClock | null>(null)

  const { isPlaying, season, episode, kind, server } = playing
  const id = playing.media.id

  useEffect(() => {
    if (!isPlaying) return
    const left = rememberedItem(now.current.account, kind, id)
    const here = kind === 'movie' || ((left?.season ?? 1) === season && (left?.episode ?? 1) === episode)
    clock.current = {
      startedAt: Date.now(),
      from: here && left && left.progress < FINISHED ? left.progress : 0,
      runtime: now.current.playing.runtime,
      reported: null,
    }
    let last: number | null = null

    const save = (fraction: number | null) => {
      if (fraction === null || (last !== null && Math.abs(fraction - last) < 0.002)) return
      last = fraction
      const { media } = now.current.playing
      void saveWatching(now.current.account, { tmdbId: id, mediaType: kind, ...(kind === 'tv' ? { season, episode } : {}), progress: fraction, server }, media)
    }
    const saveNow = () => save(clock.current && watchedFraction(clock.current, kind, Date.now()))

    const first = setTimeout(saveNow, STARTED_S * 1000 + 500)
    const every = setInterval(saveNow, SAVE_EVERY_MS)
    const onHidden = () => {
      if (document.visibilityState === 'hidden') saveNow()
    }
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', saveNow)
    return () => {
      clearTimeout(first)
      clearInterval(every)
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', saveNow)
      const { playing: after } = now.current
      const onto = kind === 'tv' && after.isPlaying ? nextEpisode({ season, episode }, after.seasons, after.episodeCount) : null
      // On to the very next episode: this one is done with. Anywhere else, it's where they left it.
      const wentOn = onto && onto.season === after.season && onto.episode === after.episode
      if (wentOn && watchedFraction(clock.current!, kind, Date.now()) !== null) save(DONE)
      else saveNow()
      void queryClient.invalidateQueries({ queryKey: [CONTINUE_WATCHING_KEY] })
    }
    // A server of its own sitting: what the last one reported says nothing about this one
  }, [isPlaying, id, kind, season, episode, server, queryClient])

  const report = useCallback((at: PlayerPosition) => {
    if (clock.current) clock.current.reported = at
  }, [])
  return { report }
}
