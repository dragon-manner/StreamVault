/**
 * Posters for the Internet Archive's films. Its own pictures are small video
 * stills; the film's real poster is on TMDB, found by title and year. Looked
 * up a few at a time, only for cards on screen, and remembered.
 */

import { useQuery } from '@tanstack/react-query'
import type { Media } from '@/lib/config'
import { searchMedia } from '@/lib/api'
import type { LibraryItem } from './types'

export interface Artwork {
  tmdbId: number
  poster: string | null
  backdrop: string | null
  overview: string | null
}

const KEY = 'sv-app:library-artwork'
const MAX_KEPT = 600
const AT_ONCE = 4

let kept: Record<string, Artwork | null> | null = null
function store(): Record<string, Artwork | null> {
  if (kept) return kept
  try {
    kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Artwork | null>
  } catch {
    kept = {}
  }
  return kept
}
function keep(id: string, artwork: Artwork | null): void {
  const all = store()
  all[id] = artwork
  const ids = Object.keys(all)
  for (const old of ids.slice(0, Math.max(0, ids.length - MAX_KEPT))) delete all[old]
  try {
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // Looked up again next time
  }
}

let running = 0
const waiting: (() => void)[] = []
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve))
  running++
  try {
    return await work()
  } finally {
    running--
    waiting.shift()?.()
  }
}

const letters = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').replace(/^(the|a|an)(?=.{3})/, '')

const YEARS_APART = 2
/** The same film: the same name, and a year close by (uploaders give the premiere, the release or the reissue). Pure. */
export function sameFilm(item: Pick<LibraryItem, 'title' | 'year'>, media: Media): boolean {
  const names = [media.title, media.name].filter((n): n is string => !!n).map(letters)
  const year = Number((media.release_date || media.first_air_date || '').slice(0, 4))
  return names.includes(letters(item.title)) && !!item.year && !!year && Math.abs(year - item.year) <= YEARS_APART
}

/** Null while it's looked up, and when there is none. */
export function useArtwork(item: LibraryItem, enabled = true): Artwork | null {
  const id = `${item.source}:${item.id}`
  const { data } = useQuery({
    queryKey: ['library-artwork', id],
    queryFn: async () => {
      const found = (await inTurn(() => searchMedia('movie', item.title))).results.find((m) => m.poster_path && sameFilm(item, m))
      const artwork = found ? { tmdbId: found.id, poster: found.poster_path ?? null, backdrop: found.backdrop_path ?? null, overview: found.overview ?? null } : null
      keep(id, artwork)
      return artwork
    },
    initialData: () => store()[id],
    enabled: enabled && item.source === 'archive',
    staleTime: Infinity,
    retry: false,
  })
  return data ?? null
}
