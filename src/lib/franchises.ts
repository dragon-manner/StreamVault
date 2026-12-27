import { queryOptions, useQuery } from '@tanstack/react-query'
import type { Media } from './config'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000'
const DAY_MS = 24 * 60 * 60 * 1000

/** A film and series world with a page of its own (backend/src/data/franchises.ts). */
export interface FranchiseSummary {
  slug: string
  name: string
  tagline: string
  backdrop: string
  /** TMDB collections it spans, and the films and series outside them. */
  collections: number[]
  movies: number[]
  tv: number[]
}

export interface FranchiseTitle extends Media {
  media_type: 'movie' | 'tv'
  number_of_episodes?: number
}

export interface FranchisePage {
  slug: string
  name: string
  tagline: string
  backdrop: string
  /** In the order they came out. */
  titles: FranchiseTitle[]
  minutes: number
  /** Some of it couldn't be looked up just now, and is missing. */
  partial?: boolean
}

export const FRANCHISES_PATH = '/franchises'
export const franchisePath = (slug: string) => `/franchise/${slug}`

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`)
  if (!res.ok) throw new Error(`${path} failed: ${res.status}`)
  return res.json() as Promise<T>
}

export const franchisesQuery = queryOptions({
  queryKey: ['franchises'],
  queryFn: () => getJson<FranchiseSummary[]>('/tmdb/franchises'),
  staleTime: DAY_MS,
  gcTime: DAY_MS,
})

export const franchiseQuery = (slug: string) =>
  queryOptions({
    queryKey: ['franchise', slug],
    queryFn: () => getJson<FranchisePage>(`/tmdb/franchises/${encodeURIComponent(slug)}`),
    // One with titles missing is asked for again the next time it's opened
    staleTime: (query) => (query.state.data?.partial ? 0 : 60 * 60 * 1000),
    refetchOnMount: true,
    retry: 1,
  })

/** The franchise this title belongs to, if one has it. Pure. */
export function franchiseOf(all: FranchiseSummary[], media: Pick<Media, 'id' | 'belongs_to_collection'>, kind: 'movie' | 'tv'): FranchiseSummary | null {
  const collection = media.belongs_to_collection?.id
  return all.find((f) => (kind === 'tv' ? f.tv.includes(media.id) : f.movies.includes(media.id) || (collection !== undefined && f.collections.includes(collection)))) ?? null
}

export function useFranchiseOf(media: Media, kind: 'movie' | 'tv'): FranchiseSummary | null {
  const { data } = useQuery(franchisesQuery)
  return data ? franchiseOf(data, media, kind) : null
}

export interface FranchiseEra {
  /** "1990s", "1960s – 1980s", or "Coming up" for what has no date yet. */
  label: string
  titles: FranchiseTitle[]
}

const dateOf = (t: FranchiseTitle) => t.release_date || t.first_air_date || ''

/** An era shorter than this shares its heading with the next: a row with one poster in it looks broken. */
const MIN_ERA = 6

/** The titles, already in order, a decade at a time — thin decades taken together. Pure. */
export function byEra(titles: FranchiseTitle[]): FranchiseEra[] {
  const eras: { decades: string[]; titles: FranchiseTitle[] }[] = []
  for (const title of titles.filter(dateOf)) {
    const decade = `${dateOf(title).slice(0, 3)}0s`
    const era = eras[eras.length - 1]
    if (era && (era.decades.includes(decade) || era.titles.length < MIN_ERA)) {
      era.titles.push(title)
      if (!era.decades.includes(decade)) era.decades.push(decade)
    } else eras.push({ decades: [decade], titles: [title] })
  }
  const undated = titles.filter((t) => !dateOf(t))
  return [
    ...eras.map(({ decades, titles }) => ({ label: decades.length > 1 ? `${decades[0]} – ${decades[decades.length - 1]}` : decades[0], titles })),
    ...(undated.length > 0 ? [{ label: 'Coming up', titles: undated }] : []),
  ]
}

const count = (n: number, one: string, many: string) => (n === 0 ? null : `${n} ${n === 1 ? one : many}`)

/** "46 films", "10 series", "1966–2025", "352 hours". Pure. */
export function franchiseFacts({ titles, minutes }: Pick<FranchisePage, 'titles' | 'minutes'>): string[] {
  const years = titles.map((t) => dateOf(t).slice(0, 4)).filter(Boolean)
  const [first, last] = [years[0], years[years.length - 1]]
  const films = titles.filter((t) => t.media_type === 'movie').length
  return [
    count(films, 'film', 'films'),
    count(titles.length - films, 'series', 'series'),
    first && (first === last ? first : `${first}–${last}`),
    count(Math.round(minutes / 60), 'hour', 'hours'),
  ].filter((fact): fact is string => !!fact)
}
