const API_BASE = import.meta.env.VITE_API_URL

interface TmdbVideo {
  key: string
  site: string
  type: string
  official?: boolean
  name: string
  iso_639_1?: string
  published_at?: string
}

export interface Trailer {
  /** YouTube video id. */
  key: string
  name: string
}

const VIDEO_TYPES = ['Trailer', 'Teaser']

/** An official trailer first, then any trailer, then a teaser; English ones and newer ones ahead. Pure. */
export function pickTrailer(all: TmdbVideo[]): Trailer | null {
  const videos = all.filter((v) => v.site === 'YouTube' && VIDEO_TYPES.includes(v.type))
  const score = (v: TmdbVideo) => VIDEO_TYPES.indexOf(v.type) * 4 + (v.official ? 0 : 2) + (v.iso_639_1 === 'en' ? 0 : 1)
  const best = [...videos].sort((a, b) => score(a) - score(b) || (b.published_at ?? '').localeCompare(a.published_at ?? ''))[0]
  return best ? { key: best.key, name: best.name } : null
}

/** The title's trailer on YouTube. Null when there's none. */
export async function fetchTrailer(kind: 'movie' | 'tv', id: number): Promise<Trailer | null> {
  const res = await fetch(`${API_BASE}/tmdb/${kind}/${id}/videos`)
  if (!res.ok) return null
  return pickTrailer(((await res.json()) as { results?: TmdbVideo[] }).results ?? [])
}

export const YOUTUBE_ORIGIN = 'https://www.youtube-nocookie.com'

/** YouTube's player for this trailer. YouTube refuses embeds that send no referrer (error 153) — frame it with one. */
export function trailerUrl(key: string, options: Record<string, string | number> = {}): string {
  const params = new URLSearchParams({ autoplay: '1', rel: '0', playsinline: '1', ...Object.fromEntries(Object.entries(options).map(([k, v]) => [k, String(v)])) })
  return `${YOUTUBE_ORIGIN}/embed/${encodeURIComponent(key)}?${params}`
}
