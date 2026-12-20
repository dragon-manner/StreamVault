import { describe, it, expect, mock, beforeAll } from 'bun:test'
import type { MediaType, ScoredCandidate } from '../types'

// surprise.ts reaches the ranking code, which imports lib/supabase (it needs env vars) —
// mocked before the dynamic import below, as positionBias.test.ts does
mock.module('../../lib/supabase', () => ({ supabaseAdmin: {} }))

let S: typeof import('./surprise')
beforeAll(async () => {
  S = await import('./surprise')
})

const title = (id: number, genreIds: number[], extra: Partial<ScoredCandidate> = {}): ScoredCandidate => ({
  tmdbId: id,
  mediaType: 'movie',
  title: `Title ${id}`,
  posterPath: '/p.jpg',
  backdropPath: '/b.jpg',
  overview: '',
  releaseDate: '2020-01-01',
  voteAverage: 7.5,
  voteCount: 2000,
  popularity: 50,
  genreIds,
  source: 'tmdb_similar',
  score: 1 - id / 1000,
  genreAffinityScore: 0,
  keywordAffinityScore: 0,
  castAffinityScore: 0,
  directorAffinityScore: 0,
  decadeAffinityScore: 0,
  popularityScore: 0,
  freshnessScore: 0,
  qualityScore: 0,
  sourceReason: '',
  ...extra,
})

/** A fixed sequence of "random" numbers, cycled. */
const seq = (...values: number[]) => {
  let i = 0
  return () => values[i++ % values.length]
}

describe('Surprise me: moods', () => {
  it('reads a series’ genres as their film counterparts', () => {
    expect(S.filmGenres('tv', [10759, 18])).toEqual([28, 12, 18])
    expect(S.filmGenres('movie', [10759])).toEqual([10759])
  })

  it('keeps a title in its mood and kind, and out of the others', () => {
    const thriller = title(1, [53, 18])
    expect(S.fitsMood(thriller, 'thrill', 'any')).toBe(true)
    expect(S.fitsMood(thriller, 'thrill', 'tv')).toBe(false)
    expect(S.fitsMood(thriller, 'laugh', 'any')).toBe(false)
    // A family film is never an edge-of-the-seat pick, even with a mystery in it
    expect(S.fitsMood(title(2, [9648, 10751]), 'thrill', 'any')).toBe(false)
    // An action series counts as action
    expect(S.fitsMood(title(3, [10759], { mediaType: 'tv' }), 'action', 'any')).toBe(true)
  })

  it('keeps series out of moods TMDB has no series genre for', () => {
    expect(S.fitsMood(title(4, [27], { mediaType: 'tv' }), 'scary', 'any')).toBe(false)
    expect(S.fitsMood(title(5, [27]), 'scary', 'any')).toBe(true)
  })

  it('wants artwork, and the bar a mood sets', () => {
    expect(S.fitsMood(title(6, [878], { backdropPath: null }), 'mind', 'any')).toBe(false)
    expect(S.fitsMood(title(7, [878], { voteAverage: 6.5 }), 'mind', 'any')).toBe(false)
    expect(S.fitsMood(title(8, [18], { voteCount: 50_000 }), 'gem', 'any')).toBe(false)
    expect(S.fitsMood(title(9, [18], { voteAverage: 7.9, voteCount: 900 }), 'gem', 'any')).toBe(true)
    // This month's release with few votes yet isn't hidden, it's early
    const lastWeek = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10)
    expect(S.fitsMood(title(10, [18], { voteAverage: 7.9, voteCount: 900, releaseDate: lastWeek }), 'gem', 'any')).toBe(false)
  })

  it('never offers a poorly rated or barely rated title', () => {
    expect(S.fitsMood(title(11, [35], { voteAverage: 6.1 }), 'laugh', 'any')).toBe(false)
    expect(S.fitsMood(title(12, [35], { voteAverage: 9.6, voteCount: 12 }), 'any', 'any')).toBe(false)
  })
})

describe('Surprise me: the draw', () => {
  it('never repeats and favours the best', () => {
    const ranked = Array.from({ length: 40 }, (_, i) => i)
    const counts = new Array(40).fill(0)
    // mulberry32: a seeded, evenly spread sequence
    let state = 42
    const rng = () => {
      state = (state + 0x6d2b79f5) | 0
      let t = Math.imul(state ^ (state >>> 15), 1 | state)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    for (let run = 0; run < 2000; run++) {
      const drawn = S.drawWeighted(ranked, 1, rng)
      counts[drawn[0]]++
    }
    // Only the best 30 are drawn from; the first far more often than the 29th
    expect(counts.slice(30).every((c) => c === 0)).toBe(true)
    expect(counts[0]).toBeGreaterThan(counts[29] * 4)
    const many = S.drawWeighted(ranked, 8, rng)
    expect(new Set(many).size).toBe(8)
  })

  it('returns what there is when there is less than asked', () => {
    expect(S.drawWeighted([1, 2], 8, seq(0.5))).toHaveLength(2)
    expect(S.drawWeighted([], 8, seq(0.5))).toEqual([])
  })
})

describe('Surprise me: picks', () => {
  it('draws from the viewer’s own recommendations in the mood, leaving out what was offered', async () => {
    const ranked = Array.from({ length: 40 }, (_, i) => title(i + 1, i % 2 === 0 ? [35] : [53], { seedTitle: 'Dark' }))
    const picks = await S.surprise({
      profile: S.emptyProfile(),
      ranked,
      personal: true,
      mood: 'laugh',
      kind: 'any',
      exclude: new Set(['movie:1', 'movie:3']),
      random: seq(0.1, 0.7, 0.4),
    })
    expect(picks).toHaveLength(S.PICKS)
    expect(picks.every((p) => p.genreIds.includes(35))).toBe(true)
    expect(picks.some((p) => p.tmdbId === 1 || p.tmdbId === 3)).toBe(false)
    expect(picks[0].reason).toBe('Because you watched Dark')
  })

  it('says why in the viewer’s own terms', () => {
    const profile = { ...S.emptyProfile(), genreVector: { 80: 0.9, 18: 0.3 } }
    expect(S.reasonFor(title(1, [18, 80], { source: 'genre_discovery' }), profile, false)).toBe('Picked for your taste in Crime')
    // These sources' seeds are labels, not titles
    expect(S.reasonFor(title(2, [18], { source: 'cast_discovery', seedTitle: 'Starring Al Pacino' }), profile, true)).toBe('Starring Al Pacino')
    expect(S.reasonFor(title(4, [18], { source: 'keyword_discovery', seedTitle: 'Heist' }), profile, true)).toBe('Themes you enjoy: heist')
    expect(S.reasonFor(title(3, [99], { voteAverage: 8.4, voteCount: 25_000 }), S.emptyProfile(), false)).toBe('Rated 8.4 by 25k viewers')
  })
})

describe('Surprise me: query', () => {
  it('reads only what it knows', () => {
    const q = S.parseSurpriseQuery({ mood: 'thrill', type: 'tv', exclude: 'movie:12,tv:9,evil:1,movie:abc' })
    expect(q).toEqual({ mood: 'thrill', kind: 'tv', exclude: new Set(['movie:12', 'tv:9']) })
    const bad = S.parseSurpriseQuery({ mood: 'nope', type: 'book' })
    expect(bad.mood).toBe('any')
    expect(bad.kind).toBe('any' as MediaType | 'any')
  })
})
