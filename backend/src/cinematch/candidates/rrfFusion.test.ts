import { describe, expect, it } from 'bun:test'
import { rrfFuse } from './rrfFusion'
import type { Candidate, CandidateSource } from '../types'

const candidate = (tmdbId: number, source: CandidateSource, seedTitle?: string): Candidate => ({
  tmdbId,
  mediaType: 'movie',
  title: `Movie ${tmdbId}`,
  posterPath: null,
  backdropPath: null,
  overview: '',
  releaseDate: '2010-01-01',
  popularity: 50,
  voteAverage: 8,
  voteCount: 10_000,
  genreIds: [16],
  source,
  seedTitle,
})

describe('rrfFuse', () => {
  it('labels a title with the most trusted source that found it, and that source’s seed', () => {
    const fused = rrfFuse([
      { source: 'popular_fallback', candidates: [candidate(862, 'popular_fallback')] },
      { source: 'tmdb_recommendations', candidates: [candidate(862, 'tmdb_recommendations', 'Finding Nemo')] },
      { source: 'genre_discovery', candidates: [candidate(862, 'genre_discovery', 'Animation')] },
    ])
    expect(fused).toHaveLength(1)
    expect(fused[0].source).toBe('tmdb_recommendations')
    expect(fused[0].seedTitle).toBe('Finding Nemo')
    expect(fused[0].sources).toEqual(['popular_fallback', 'tmdb_recommendations', 'genre_discovery'])
  })

  it('keeps the first label when a later source is no more trusted', () => {
    const fused = rrfFuse([
      { source: 'collaborative', candidates: [candidate(1, 'collaborative')] },
      { source: 'trending', candidates: [candidate(1, 'trending')] },
    ])
    expect(fused[0].source).toBe('collaborative')
  })

  it('ranks titles more sources agree on first', () => {
    const fused = rrfFuse([
      { source: 'tmdb_recommendations', candidates: [candidate(1, 'tmdb_recommendations'), candidate(2, 'tmdb_recommendations')] },
      { source: 'collaborative', candidates: [candidate(2, 'collaborative')] },
    ])
    expect(fused.map((c) => c.tmdbId)).toEqual([2, 1])
  })
})
