import { getGuestProgress } from '@/lib/api'

/**
 * "Surprise me" — one title to watch now, in a mood, from CineMatch's
 * picks for this viewer (backend cinematch/mixer/surprise.ts). A batch
 * comes at once; "another" takes the next one, and a new batch leaves out
 * everything already offered this session.
 */
const API_BASE = import.meta.env.VITE_API_URL

export type SurpriseMood = 'any' | 'laugh' | 'thrill' | 'mind' | 'feelgood' | 'action' | 'scary' | 'romance' | 'real' | 'gem'
export type SurpriseKind = 'any' | 'movie' | 'tv'

export interface SurprisePick {
  tmdbId: number
  mediaType: 'movie' | 'tv'
  title: string
  posterPath: string | null
  backdropPath: string | null
  overview: string
  releaseDate: string
  voteAverage: number
  genreIds: number[]
  reason: string
}

/** Moods with no series on TMDB's side — the kind switch stands at films for them. */
export const FILMS_ONLY: ReadonlySet<SurpriseMood> = new Set(['scary', 'romance'])

/** Titles offered this session — a new batch never brings them back. */
const offered = new Set<string>()
export const pickKey = (p: { mediaType: string; tmdbId: number }) => `${p.mediaType}:${p.tmdbId}`
export function markOffered(pick: SurprisePick): void {
  offered.add(pickKey(pick))
}

export class SurpriseError extends Error {
  constructor(public readonly status: number) {
    super(status === 429 ? 'Too many surprises at once — give it a minute.' : 'Couldn’t reach StreamVault. Check the connection and try again.')
  }
}

export async function fetchSurprise({ mood, kind, token }: { mood: SurpriseMood; kind: SurpriseKind; token?: string }): Promise<SurprisePick[]> {
  const exclude = new Set(offered)
  // A guest's history lives on the device: what it watched isn't a surprise
  if (!token) for (const item of getGuestProgress()) exclude.add(`${item.mediaType}:${item.tmdbId}`)
  const params = new URLSearchParams({ mood, type: kind })
  // The newest exclusions matter most; the URL stays short
  const recent = [...exclude].slice(-150)
  if (recent.length) params.set('exclude', recent.join(','))
  const path = token ? '/recommendations/surprise' : '/recommendations/guest/surprise'
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}?${params}`, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)
  } catch {
    throw new SurpriseError(0)
  }
  if (!res.ok) throw new SurpriseError(res.status)
  const data = (await res.json()) as { picks?: SurprisePick[] }
  // The URL carries the newest exclusions only: an older one that comes back is still left out
  return (data.picks ?? []).filter((p) => p.backdropPath && p.posterPath && !offered.has(pickKey(p)))
}

const PREFS_KEY = 'sv-app:surprise'

/** The mood and kind picked last time — the sheet opens on them. */
export function readSurprisePrefs(): { mood: SurpriseMood; kind: SurpriseKind } {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as { mood?: SurpriseMood; kind?: SurpriseKind } | null
    return { mood: saved?.mood ?? 'any', kind: saved?.kind ?? 'any' }
  } catch {
    return { mood: 'any', kind: 'any' }
  }
}

export function saveSurprisePrefs(prefs: { mood: SurpriseMood; kind: SurpriseKind }): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    /* private mode: it opens on "anything" next time */
  }
}

// ── Open / closed, for the buttons and the sheet (App mounts the sheet) ──

let open = false
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

export function openSurprise(): void {
  open = true
  emit()
}
export function closeSurprise(): void {
  open = false
  emit()
}
export function subscribeSurprise(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const isSurpriseOpen = () => open
