import type { Franchise } from '../data/franchises'

/** What TMDB's film and series details say that a franchise page shows. */
interface TitleDetails {
  id?: number
  title?: string
  name?: string
  poster_path?: string | null
  backdrop_path?: string | null
  overview?: string
  vote_average?: number
  vote_count?: number
  release_date?: string
  first_air_date?: string
  runtime?: number | null
  number_of_seasons?: number
  number_of_episodes?: number
  episode_run_time?: number[]
  last_episode_to_air?: { runtime?: number | null } | null
}

export interface FranchiseTitle {
  id: number
  media_type: 'movie' | 'tv'
  title?: string
  name?: string
  poster_path: string | null
  backdrop_path: string | null
  overview: string
  vote_average: number
  vote_count: number
  release_date?: string
  first_air_date?: string
  /** Minutes, films only. */
  runtime?: number
  number_of_seasons?: number
  number_of_episodes?: number
}

export interface FranchisePage {
  slug: string
  name: string
  tagline: string
  backdrop: string
  /** In the order they came out; what has no date yet comes last. */
  titles: FranchiseTitle[]
  /** Everything that's out, end to end. */
  minutes: number
  /** Some of it couldn't be fetched just now. */
  partial: boolean
}

type Fetch = (endpoint: string) => Promise<unknown>

const dateOf = (t: Pick<FranchiseTitle, 'release_date' | 'first_air_date'>) => t.release_date || t.first_air_date || ''

/** One title for the page, or null when TMDB had nothing for it. Pure. */
export function toFranchiseTitle(kind: 'movie' | 'tv', details: unknown): FranchiseTitle | null {
  const d = (details ?? {}) as TitleDetails
  if (!d.id || !(d.title || d.name) || !d.poster_path) return null
  const base = {
    id: d.id,
    media_type: kind,
    poster_path: d.poster_path,
    backdrop_path: d.backdrop_path ?? null,
    overview: d.overview ?? '',
    vote_average: d.vote_average ?? 0,
    vote_count: d.vote_count ?? 0,
  }
  return kind === 'movie'
    ? { ...base, title: d.title, release_date: d.release_date || undefined, runtime: d.runtime || undefined }
    : { ...base, name: d.name, first_air_date: d.first_air_date || undefined, number_of_seasons: d.number_of_seasons, number_of_episodes: d.number_of_episodes }
}

/** A series, every episode of it, in minutes — 0 when nobody says how long one is. Pure. */
export function seriesMinutes(details: unknown): number {
  const d = (details ?? {}) as TitleDetails
  return (d.number_of_episodes ?? 0) * (d.episode_run_time?.[0] || d.last_episode_to_air?.runtime || 0)
}

/** Everything in a franchise, from TMDB. A title that can't be fetched is left out, and the page says it's partial. */
export async function buildFranchise(franchise: Franchise, fetchTMDB: Fetch, today: string): Promise<FranchisePage> {
  let partial = false
  const ask = async (endpoint: string) => {
    try {
      return await fetchTMDB(endpoint)
    } catch {
      return null
    }
  }

  const collections = await Promise.all(franchise.collections.map((id) => ask(`/collection/${id}`)))
  const films = new Set(franchise.movies)
  for (const collection of collections) {
    const { parts } = (collection ?? {}) as { parts?: { id: number }[] }
    if (!parts?.length) partial = true
    for (const part of parts ?? []) films.add(part.id)
  }

  const wanted = [...[...films].map((id) => ({ kind: 'movie' as const, id })), ...franchise.tv.map((id) => ({ kind: 'tv' as const, id }))]
  const answers = await Promise.all(wanted.map(async ({ kind, id }) => ({ kind, details: await ask(`/${kind}/${id}`) })))

  let minutes = 0
  const titles: FranchiseTitle[] = []
  for (const { kind, details } of answers) {
    // fetchTMDB answers a request it couldn't make with an empty list
    if (!(details as TitleDetails | null)?.id) partial = true
    const title = toFranchiseTitle(kind, details)
    if (!title) continue
    titles.push(title)
    if (dateOf(title) && dateOf(title) <= today) minutes += kind === 'movie' ? (title.runtime ?? 0) : seriesMinutes(details)
  }
  titles.sort((a, b) => (dateOf(a) || '9999').localeCompare(dateOf(b) || '9999') || a.id - b.id)

  const { slug, name, tagline, backdrop } = franchise
  return { slug, name, tagline, backdrop, titles, minutes, partial }
}
