import { useEffect, useMemo } from 'react'
import { useAuth0 } from '@auth0/auth0-react'
import type { Media } from '@/lib/config'
import { useRecommendations } from '@/hooks/useRecommendations'
import { useContinueWatching } from '@app/components/ContinueWatchingRow'
import { recoToMedia } from '@app/lib/catalog'
import { continueCard, pickCard, publishTvHome, type TvHomeCard } from './tvHome'

/** How long Home has to settle before the TV's home screen is told (its rows load one after another). */
const SETTLE_MS = 3000

/**
 * Keeps the TV's own home screen in step with Home (src/tv/tvHome.ts): the
 * viewer's picks — the personal rows, or what's trending for someone not
 * signed in — as StreamVault's row, and what they're part-way through as
 * Continue watching. Renders nothing. TV only (HomeScreen decides).
 */
export function TvHomePublisher({ trending }: { trending: Media[] | undefined }) {
  const { isAuthenticated, isLoading: authLoading } = useAuth0()
  const { data: entries, isSuccess: continueLoaded } = useContinueWatching()
  const { sections, isLoading: recoLoading } = useRecommendations(true)

  const picks = useMemo<TvHomeCard[] | undefined>(() => {
    if (authLoading) return undefined
    const seen = new Set<string>()
    const out: TvHomeCard[] = []
    const add = (card: TvHomeCard | null) => {
      if (card && !seen.has(card.key)) {
        seen.add(card.key)
        out.push(card)
      }
    }
    // Signed in: the personal rows, first row first (taking turns would bury the best of each)
    if (isAuthenticated) for (const section of sections) section.items.forEach((item) => add(pickCard(recoToMedia(item))))
    if (out.length < 8) (trending ?? []).forEach((m) => add(pickCard(m)))
    if (out.length === 0) return undefined
    return out
  }, [authLoading, isAuthenticated, sections, trending])

  const continuing = useMemo<TvHomeCard[] | undefined>(() => {
    if (!continueLoaded) return undefined
    const now = Date.now()
    return (entries ?? []).map(({ media, item }, i) => continueCard(media, item, i, now)).filter((c): c is TvHomeCard => c !== null)
  }, [continueLoaded, entries])

  useEffect(() => {
    if (recoLoading && isAuthenticated) return
    if (!picks && !continuing) return
    const timer = setTimeout(() => publishTvHome({ picks, continuing }), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [picks, continuing, recoLoading, isAuthenticated])

  return null
}
