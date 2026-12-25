import { useMemo } from 'react'
import { useAuth0 } from '@auth0/auth0-react'
import { useQuery } from '@tanstack/react-query'
import { GUEST, readWatching, readWatchingEntries, rememberedWatching, type WatchedItem, type WatchingAccount, type WatchingEntry, type WatchingState } from './watching'

export const CONTINUE_WATCHING_KEY = 'continueWatching'
/** The account's list couldn't be read, or something waits to be sent: try again this often. */
const RETRY_MS = 60_000

/** Whose Continue Watching this is: the account's, or this device's when signed out. */
export function useWatchingAccount(): WatchingAccount & { ready: boolean } {
  const { isAuthenticated, isLoading, user, getAccessTokenSilently } = useAuth0()
  const key = isAuthenticated ? (user?.sub ?? 'user') : GUEST
  return useMemo(() => ({ key, getToken: isAuthenticated ? () => getAccessTokenSilently() : null, ready: !isLoading }), [key, isAuthenticated, isLoading, getAccessTokenSilently])
}

/** The unfinished titles, latest first. */
export function useContinueWatching(): { entries: WatchingEntry[]; state: WatchingState } {
  const account = useWatchingAccount()
  const { data } = useQuery({
    queryKey: [CONTINUE_WATCHING_KEY, account.key, 'app'],
    queryFn: () => readWatchingEntries(account),
    // Last time's row at once, once it's known whose
    placeholderData: () => (account.ready ? { entries: rememberedWatching(account), state: 'ok' as const } : undefined),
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
