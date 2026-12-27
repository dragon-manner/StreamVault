import { useMemo } from 'react'
import { useAuth0 } from '@auth0/auth0-react'
import { useQuery } from '@tanstack/react-query'
import type { Media } from '@/lib/config'
import { FINISHED, GUEST, readWatching, readWatchingEntries, rememberedItems, rememberedWatching, upNext, type WatchedItem, type WatchingAccount, type WatchingEntry, type WatchingState } from '@/lib/watching'

export const CONTINUE_WATCHING_KEY = 'continueWatching'
/** The account's list couldn't be read, or something waits to be sent: try again this often. */
const RETRY_MS = 60_000

/** Whose Continue Watching this is: the account's, or this device's when signed out. */
export function useWatchingAccount(): WatchingAccount & { ready: boolean } {
  const { isAuthenticated, isLoading, user, getAccessTokenSilently } = useAuth0()
  const key = isAuthenticated ? (user?.sub ?? 'user') : GUEST
  return useMemo(() => ({ key, getToken: isAuthenticated ? () => getAccessTokenSilently() : null, ready: !isLoading }), [key, isAuthenticated, isLoading, getAccessTokenSilently])
}

/** Where the row is shown. The website's goes on to a show's next episode; the app's lists the unfinished. */
export type WatchingSurface = 'app' | 'site'

/** The unfinished titles, latest first. */
export function useContinueWatching(surface: WatchingSurface = 'app'): { entries: WatchingEntry[]; state: WatchingState } {
  const account = useWatchingAccount()
  const options = { upNext: surface === 'site' }
  const { data } = useQuery({
    queryKey: [CONTINUE_WATCHING_KEY, account.key, surface],
    queryFn: () => readWatchingEntries(account, options),
    // Last time's row at once, once it's known whose
    placeholderData: () => (account.ready ? { entries: rememberedWatching(account, options), state: 'ok' as const } : undefined),
    enabled: account.ready,
    // Couldn't be read last time: ask again whenever Home is opened
    staleTime: (query) => (query.state.data?.state === 'offline' ? 0 : 60_000),
    refetchOnMount: true,
    refetchInterval: (query) => (query.state.data?.state === 'offline' ? RETRY_MS : false),
  })
  return data ?? NOTHING
}
const NOTHING: { entries: WatchingEntry[]; state: WatchingState } = { entries: [], state: 'ok' }

/**
 * Where this title was left, finished or not: the title page goes on to the
 * next episode after one watched to its end, which the row leaves out (it
 * lists the unfinished only).
 */
export function useLastWatched(kind: 'movie' | 'tv', id: number): WatchedItem | undefined {
  const account = useWatchingAccount()
  const { data } = useQuery({
    queryKey: [CONTINUE_WATCHING_KEY, account.key, 'all'],
    queryFn: async () => (await readWatching(account)).items,
    enabled: account.ready,
    staleTime: 60_000,
    refetchOnMount: true,
  })
  return data?.find((i) => i.tmdbId === id && i.mediaType === kind)
}

/** Where to pick this title up again (0–1 of it seen): a show watched to an episode's end goes on to the next. */
export interface ResumePoint {
  season?: number
  episode?: number
  progress: number
  /** Where it was playing: an embedded player remembers the viewer's place itself. */
  server?: string
}

export function useResumePoint(media: Media, kind: 'movie' | 'tv'): ResumePoint | null {
  const account = useWatchingAccount()
  const { data } = useQuery({
    queryKey: [CONTINUE_WATCHING_KEY, account.key, 'all'],
    queryFn: async () => (await readWatching(account)).items,
    // What this device knows is right nearly always, and there at once
    placeholderData: () => (account.ready ? rememberedItems(account) : undefined),
    enabled: account.ready,
    staleTime: 60_000,
    refetchOnMount: true,
  })
  return useMemo(() => {
    const left = data?.find((i) => i.tmdbId === media.id && i.mediaType === kind)
    const at = left && (left.progress < FINISHED ? left : upNext(left, media))
    if (!at) return null
    return { progress: at.progress, server: at.server ?? undefined, ...(kind === 'tv' ? { season: at.season ?? 1, episode: at.episode ?? 1 } : {}) }
  }, [data, media, kind])
}
