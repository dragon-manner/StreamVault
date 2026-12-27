import type { Media } from './config'

/** Votes a title needs before it's suggested. */
const MIN_VOTES = 100

const known = (m: Media) => !!m.poster_path && (m.vote_count ?? 0) >= MIN_VOTES

/**
 * What to watch after this: TMDB's recommendations (what people who liked it
 * went on to), closest first. "Similar" only shares genres and keywords, so it
 * fills in the best known of its own when there are few. Pure.
 */
export function suggestions({ recommendations, similar }: Pick<Media, 'recommendations' | 'similar'>, limit: number): Media[] {
  const picks = (recommendations?.results ?? []).filter(known)
  const seen = new Set(picks.map((m) => m.id))
  const spare = (similar?.results ?? [])
    .filter((m) => known(m) && !seen.has(m.id))
    .sort((a, b) => (b.vote_count ?? 0) - (a.vote_count ?? 0))
  return [...picks, ...spare].slice(0, limit)
}
