import { useQuery } from '@tanstack/react-query'
import { fetchSkipSegments } from '@/lib/api'
import type { SkipSegments } from '@/lib/skipSegments'

export interface SkipSegmentsQuery {
  tmdbId?: number | null
  mediaType: 'movie' | 'tv'
  season?: number
  episode?: number
  /** The playing file's length in seconds, when known: picks the version timed on the closest cut. */
  durationS?: number | null
}

/** File lengths this close share an answer (the backend buckets them the same way). */
const DURATION_BUCKET_S = 60

/**
 * The intro, recap and credits times for what's playing (lib/skipSegments) —
 * null until known, or when there's nothing to ask about (no TMDB id: an F1
 * session).
 */
export function useSkipSegments({ tmdbId, mediaType, season, episode, durationS }: SkipSegmentsQuery, enabled = true): SkipSegments | null {
  const bucket = durationS && durationS > 0 ? Math.round(durationS / DURATION_BUCKET_S) : 0
  const title = ['skip-segments', mediaType, tmdbId, mediaType === 'tv' ? season : null, mediaType === 'tv' ? episode : null] as const
  const { data } = useQuery({
    queryKey: [...title, bucket],
    // Asked before the file's length is known (while its release is found), then again with it: the first
    // answer stands in meanwhile — for the same film or episode only, never another episode's times
    placeholderData: (previous, previousQuery) =>
      previousQuery && title.every((part, i) => previousQuery.queryKey[i] === part) ? previous : undefined,
    queryFn: () =>
      fetchSkipSegments({ tmdbId: tmdbId!, mediaType, season, episode, durationS: bucket ? bucket * DURATION_BUCKET_S : undefined }),
    enabled: enabled && !!tmdbId,
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
    retry: 1,
  })
  return data ?? null
}
