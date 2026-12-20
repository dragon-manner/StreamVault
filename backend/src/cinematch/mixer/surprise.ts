// ============================================================
// CineMatch AI — "Surprise me"
//
// One title to watch now, for a viewer who doesn't know what they want —
// in the mood they pick (or any), from what CineMatch already ranks for
// them. The viewer's ranked recommendations come first; when a mood leaves
// too few of those, a few TMDB lists for that mood (in the viewer's
// languages) are filtered and ranked for the same profile and joined in.
// The pick is drawn at random from the best of them, weighted towards the
// top: a surprise each time, never a bad one. A handful comes back at once,
// so "another" in the app is instant.
// ============================================================

import { Candidate, MediaType, ScoredCandidate, TMDB_GENRES, UserProfile } from '../types'
import { fetchTMDB, mapTMDBItem, toPagedResults } from '../utils/tmdb'
import { applyFilters } from '../filtering'
import { rankCandidates } from '../ranking'
import { discoveryLanguages } from '../candidates/genreDiscovery'

export const SURPRISE_MOODS = ['any', 'laugh', 'thrill', 'mind', 'feelgood', 'action', 'scary', 'romance', 'real', 'gem'] as const
export type SurpriseMood = (typeof SURPRISE_MOODS)[number]
export type SurpriseKind = 'any' | MediaType

interface MoodSpec {
  /** A pick has one of these genres (film numbering; a series' genres are read as their film counterparts). Empty: any. */
  anyOf: number[]
  /** …and none of these. */
  noneOf: number[]
  minRating?: number
  /** Vote count a pick stays under — hidden gems are the good ones fewer people found. */
  maxVotes?: number
  /** TMDB numbers no such genre for series (horror, romance). */
  filmsOnly?: boolean
  /** TMDB discover filters for the lists read when the viewer's own picks run short (`|` = any of). */
  discover: Partial<Record<MediaType, Record<string, string>>>
}

const MOODS: Record<SurpriseMood, MoodSpec> = {
  any: {
    anyOf: [],
    noneOf: [],
    discover: {
      movie: { sort_by: 'vote_count.desc', 'vote_average.gte': '7.2' },
      tv: { sort_by: 'vote_count.desc', 'vote_average.gte': '7.6', without_genres: '10767,10763,10764,10766' },
    },
  },
  laugh: {
    anyOf: [35],
    noneOf: [27, 10752],
    discover: {
      movie: { with_genres: '35', without_genres: '27,10752', 'vote_count.gte': '300', 'vote_average.gte': '6.6' },
      tv: { with_genres: '35', without_genres: '10767,10763,10764,10766', 'vote_count.gte': '150', 'vote_average.gte': '7.2' },
    },
  },
  thrill: {
    anyOf: [53, 80, 9648],
    noneOf: [16, 10751, 35],
    discover: {
      movie: { with_genres: '53|80', without_genres: '16,10751,35', 'vote_count.gte': '400', 'vote_average.gte': '6.8' },
      tv: { with_genres: '80|9648', without_genres: '16,10751,35', 'vote_count.gte': '150', 'vote_average.gte': '7.4' },
    },
  },
  mind: {
    anyOf: [878, 9648],
    noneOf: [16, 10751, 35],
    minRating: 7.2,
    discover: {
      movie: { with_genres: '878|9648', without_genres: '16,10751,35', 'vote_count.gte': '800', 'vote_average.gte': '7.2' },
      tv: { with_genres: '10765|9648', without_genres: '16,10751,35', 'vote_count.gte': '200', 'vote_average.gte': '7.6' },
    },
  },
  feelgood: {
    anyOf: [35, 10751, 10749, 16, 10402],
    noneOf: [27, 53, 80, 10752],
    minRating: 6.8,
    discover: {
      movie: { with_genres: '35|10751|10749', without_genres: '27,53,80,10752', 'vote_count.gte': '500', 'vote_average.gte': '7' },
      tv: { with_genres: '35|10751', without_genres: '80,9648,10768,10767,10763,10764,10766', 'vote_count.gte': '150', 'vote_average.gte': '7.4' },
    },
  },
  action: {
    anyOf: [28, 12],
    noneOf: [],
    discover: {
      movie: { with_genres: '28|12', 'vote_count.gte': '800', 'vote_average.gte': '6.8' },
      tv: { with_genres: '10759', 'vote_count.gte': '200', 'vote_average.gte': '7.4' },
    },
  },
  scary: {
    anyOf: [27],
    noneOf: [10751, 16],
    filmsOnly: true,
    discover: { movie: { with_genres: '27', 'vote_count.gte': '300', 'vote_average.gte': '6.4' } },
  },
  romance: {
    anyOf: [10749],
    noneOf: [27],
    filmsOnly: true,
    discover: { movie: { with_genres: '10749', without_genres: '27', 'vote_count.gte': '300', 'vote_average.gte': '6.8' } },
  },
  real: {
    anyOf: [99, 36],
    noneOf: [],
    discover: {
      movie: { with_genres: '99|36', 'vote_count.gte': '150', 'vote_average.gte': '7.2' },
      tv: { with_genres: '99', 'vote_count.gte': '50', 'vote_average.gte': '7.6' },
    },
  },
  gem: {
    anyOf: [],
    noneOf: [],
    minRating: 7.4,
    maxVotes: 4000,
    discover: {
      movie: { sort_by: 'vote_average.desc', 'vote_count.gte': '300', 'vote_count.lte': '4000', 'vote_average.gte': '7.4' },
      tv: { sort_by: 'vote_average.desc', 'vote_count.gte': '100', 'vote_count.lte': '1500', 'vote_average.gte': '7.8', without_genres: '10767,10763,10764,10766,16' },
    },
  },
}

/** Below this a pick isn't one anybody would thank us for, whatever the mood. */
const MIN_RATING = 6.4
/** Fewer votes than this and the rating means little (a week-old release, a niche special). */
const MIN_VOTES = 60
/** A hidden gem has been out a while: a new release with few votes yet isn't hidden, it's early. */
const GEM_MIN_AGE_MS = 365 * 24 * 60 * 60 * 1000

/** A series' genres as their film counterparts, so one mood reads both. */
const TV_AS_FILM: Record<number, number[]> = { 10759: [28, 12], 10765: [878, 14], 10768: [10752] }

export function filmGenres(type: MediaType, genres: number[]): number[] {
  if (type === 'movie') return genres
  return genres.flatMap((g) => TV_AS_FILM[g] ?? [g])
}

export function fitsMood(c: Candidate, mood: SurpriseMood, kind: SurpriseKind): boolean {
  const spec = MOODS[mood]
  if (kind !== 'any' && c.mediaType !== kind) return false
  if (spec.filmsOnly && c.mediaType !== 'movie') return false
  if (!c.posterPath || !c.backdropPath) return false
  const genres = filmGenres(c.mediaType, c.genreIds)
  if (spec.anyOf.length > 0 && !genres.some((g) => spec.anyOf.includes(g))) return false
  if (genres.some((g) => spec.noneOf.includes(g))) return false
  if (c.voteAverage < Math.max(MIN_RATING, spec.minRating ?? 0) || c.voteCount < MIN_VOTES) return false
  if (spec.maxVotes) {
    if (c.voteCount > spec.maxVotes) return false
    const released = Date.parse(c.releaseDate)
    if (!Number.isFinite(released) || Date.now() - released < GEM_MIN_AGE_MS) return false
  }
  return true
}

/** Fewer of the viewer's own picks than this in the mood: the mood's lists are read too. */
const ENOUGH_OWN = 14
/** The pick is drawn from this many of the best. */
const DRAW_FROM = 30
export const PICKS = 8

const MOVIE_GENRE_NAME: Record<number, string> = { ...TMDB_GENRES, 878: 'Sci-Fi', 10749: 'Romance' }

/** The mood's lists, in the viewer's languages, for the kinds asked for. */
async function moodLists(mood: SurpriseMood, kind: SurpriseKind, profile: UserProfile): Promise<Candidate[]> {
  const spec = MOODS[mood]
  const types = (['movie', 'tv'] as const).filter((t) => (kind === 'any' || kind === t) && spec.discover[t])
  const languages = discoveryLanguages(profile.languageVector)
  const tasks: Promise<Candidate[]>[] = []
  for (const type of types) {
    for (const language of languages) {
      for (const page of ['1', '2']) {
        const params = new URLSearchParams({ sort_by: 'popularity.desc', ...spec.discover[type], page })
        if (language) {
          params.set('with_original_language', language)
          // TMDB's voters are mostly English-speaking: a Hindi hit has hundreds of votes, not thousands
          const floor = Number(params.get('vote_count.gte') ?? 0)
          if (floor > 40) params.set('vote_count.gte', '40')
          params.delete('vote_count.lte')
        }
        tasks.push(
          fetchTMDB(`/discover/${type}?${params.toString()}`).then((data) =>
            toPagedResults(data)
              .map((r) => mapTMDBItem(r, type, 'genre_discovery'))
              .filter((c): c is Candidate => c !== null)
          )
        )
      }
    }
  }
  const settled = await Promise.allSettled(tasks)
  return settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
}

export interface SurprisePick {
  tmdbId: number
  mediaType: MediaType
  title: string
  posterPath: string | null
  backdropPath: string | null
  overview: string
  releaseDate: string
  voteAverage: number
  genreIds: number[]
  /** Why this one, in a few words: "Because you watched Dark". */
  reason: string
}

/** Why this title, for this viewer — from where CineMatch found it, else from their taste. */
export function reasonFor(c: ScoredCandidate, profile: UserProfile, personal: boolean): string {
  if (personal && c.seedTitle) {
    switch (c.source) {
      case 'tmdb_similar':
      case 'tmdb_recommendations':
        return `Because you watched ${c.seedTitle}`
      // These sources' seeds are labels, not titles: a theme ("Heist"), a person ("Starring Aamir Khan")
      case 'keyword_discovery':
        return `Themes you enjoy: ${c.seedTitle.toLowerCase()}`
      case 'cast_discovery':
        return c.seedTitle.startsWith('Starring ') ? c.seedTitle : `With ${c.seedTitle}`
      case 'genre_discovery':
        return `For your love of ${c.seedTitle}`
    }
  }
  if (personal && c.source === 'collaborative') return 'Loved by viewers with your taste'
  // The genre of this title the viewer is most into
  const genres = filmGenres(c.mediaType, c.genreIds).filter((g) => (profile.genreVector[g] ?? 0) > 0.15)
  const top = genres.sort((a, b) => (profile.genreVector[b] ?? 0) - (profile.genreVector[a] ?? 0))[0]
  if (top && MOVIE_GENRE_NAME[top]) return `Picked for your taste in ${MOVIE_GENRE_NAME[top]}`
  if (c.voteAverage >= 7.5 && c.voteCount >= 1000) return `Rated ${c.voteAverage.toFixed(1)} by ${c.voteCount >= 10000 ? `${Math.round(c.voteCount / 1000)}k` : c.voteCount.toLocaleString('en')} viewers`
  if (c.source === 'trending') return 'Everyone’s watching it this week'
  return c.voteAverage >= 7.5 ? 'Highly rated' : 'Popular right now'
}

/**
 * `count` titles drawn from `ranked` (best first) without repeats, each
 * draw favouring the better ones (weight 1/(rank+2): the best is about
 * eleven times likelier than the 30th, and any of them can come up).
 */
export function drawWeighted<T>(ranked: T[], count: number, random: () => number = Math.random): T[] {
  const pool = ranked.slice(0, DRAW_FROM).map((item, rank) => ({ item, weight: 1 / (rank + 2) }))
  const out: T[] = []
  while (out.length < count && pool.length > 0) {
    const total = pool.reduce((s, p) => s + p.weight, 0)
    let r = random() * total
    let i = 0
    while (i < pool.length - 1 && r >= pool[i].weight) {
      r -= pool[i].weight
      i++
    }
    out.push(pool[i].item)
    pool.splice(i, 1)
  }
  return out
}

const keyOf = (c: { mediaType: MediaType; tmdbId: number }) => `${c.mediaType}:${c.tmdbId}`

export interface SurpriseInput {
  profile: UserProfile
  /** The viewer's ranked recommendations (CineMatch's home pipeline), best first. */
  ranked: ScoredCandidate[]
  /** Whether `ranked` is the viewer's own (not the everyone list a guest gets). */
  personal: boolean
  mood: SurpriseMood
  kind: SurpriseKind
  /** `movie:123` / `tv:456`: already offered this session, or watched on this device. */
  exclude: Set<string>
  random?: () => number
}

export async function surprise(input: SurpriseInput): Promise<SurprisePick[]> {
  const { profile, mood, kind, exclude, personal } = input
  const own = input.ranked.filter((c) => fitsMood(c, mood, kind) && !exclude.has(keyOf(c)))
  let pool: { c: ScoredCandidate; personal: boolean }[] = own.map((c) => ({ c, personal }))

  if (own.length < ENOUGH_OWN) {
    const seen = new Set([...own.map(keyOf), ...exclude])
    const lists = (await moodLists(mood, kind, profile)).filter((c) => !seen.has(keyOf(c)))
    const ranked = await rankCandidates(applyFilters(lists, profile), profile)
    const extra = ranked.filter((c) => fitsMood(c, mood, kind))
    // The viewer's own picks keep their place; the lists' are ranked by the same scorer for the same profile
    pool = [...pool, ...extra.map((c) => ({ c, personal: false }))].sort((a, b) => b.c.score - a.c.score)
  }

  return drawWeighted(pool, PICKS, input.random).map(({ c, personal: own }) => ({
    tmdbId: c.tmdbId,
    mediaType: c.mediaType,
    title: c.title,
    posterPath: c.posterPath,
    backdropPath: c.backdropPath,
    overview: c.overview,
    releaseDate: c.releaseDate,
    voteAverage: c.voteAverage,
    genreIds: c.genreIds,
    reason: reasonFor(c, profile, own),
  }))
}

/** A guest's profile: no history, no taste — CineMatch's everyone list and the mood's lists decide. */
export function emptyProfile(): UserProfile {
  return {
    userId: 'guest',
    genreVector: {},
    keywordVector: {},
    castVector: {},
    directorVector: {},
    decadeVector: {},
    watchedIds: new Set<number>(),
    favoritedIds: new Set<number>(),
    dislikedIds: new Set<number>(),
    categoryDislikeCounts: {},
    recentlyWatched: [],
    isNewUser: true,
  }
}

/** Query parameters, checked: an unknown mood or kind is 'any', the exclusions are well-formed and few. */
export function parseSurpriseQuery(query: Record<string, unknown>): { mood: SurpriseMood; kind: SurpriseKind; exclude: Set<string> } {
  const mood = (SURPRISE_MOODS as readonly string[]).includes(String(query.mood)) ? (query.mood as SurpriseMood) : 'any'
  const kind: SurpriseKind = query.type === 'movie' || query.type === 'tv' ? query.type : 'any'
  const exclude = new Set(
    String(query.exclude ?? '')
      .split(',')
      .filter((k) => /^(movie|tv):\d{1,9}$/.test(k))
      .slice(0, 300)
  )
  return { mood, kind, exclude }
}
