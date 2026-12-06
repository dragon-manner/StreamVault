/**
 * Skip times for the Premium players — Netflix's "Skip Intro", "Skip Recap"
 * and the next episode offered when the credits start.
 *
 * Source: TheIntroDB (api.theintrodb.org), a community database of intro,
 * recap, credits and preview segments addressed by TMDB id (plus season and
 * episode for a series). Reads need no key; anonymous callers get 30 reads
 * per 10 s and 5,000 a day per address, so every answer is cached here —
 * found segments for a week (they don't change once agreed on), nothing
 * found for a day — and the players ask once per episode.
 *
 * Measured 2026-12-06 from India: 130–720 ms an answer. Breaking Bad,
 * Game of Thrones, The Office, Jujutsu Kaisen (intro, credits, preview),
 * Panchayat and Severance (credits only), Interstellar and Inception
 * (opening logos, credits) all answered. It sends no CORS header, so the
 * browsers and the apps ask through this server.
 *
 * Times are for the edit the segment was timed on. `duration_ms` asks for the
 * version timed against the closest running time, which keeps a TV cut and a
 * Blu-ray cut apart; the players send the file's own length when they know it.
 */

import * as cache from '../services/cache'
import { logger } from './logger'

const API_BASE = 'https://api.theintrodb.org/v4/media'
const TIMEOUT_MS = 4000
const FOUND_TTL_S = 7 * 24 * 60 * 60
const EMPTY_TTL_S = 24 * 60 * 60
/** Refused for too many reads (or down): asked again after this. */
const REFUSED_TTL_S = 5 * 60
/** File lengths this close share an answer (and a cache entry). */
const DURATION_BUCKET_S = 60

/** One stretch of the film, in seconds. `end` null: to the end of the file. */
export interface SkipSegment {
  start: number
  end: number | null
}

export interface SkipSegments {
  intro: SkipSegment[]
  recap: SkipSegment[]
  credits: SkipSegment[]
  /** The next episode's preview, after the credits (anime, mostly). */
  preview: SkipSegment[]
}

export interface SkipSegmentQuery {
  tmdbId: number
  mediaType: 'movie' | 'tv'
  season?: number
  episode?: number
  /** The playing file's length, in seconds, when known. */
  durationS?: number
}

const KINDS = ['intro', 'recap', 'credits', 'preview'] as const

export const NO_SEGMENTS: SkipSegments = { intro: [], recap: [], credits: [], preview: [] }

function msToSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) / 1000 : null
}

/**
 * TheIntroDB's answer as segments in seconds. An intro or recap with no start
 * starts at 0; credits or a preview with no end run to the end. Empty
 * stretches (a recap of 0–0, which some entries carry) are dropped.
 */
export function parseSkipSegments(body: unknown): SkipSegments {
  const out: SkipSegments = { intro: [], recap: [], credits: [], preview: [] }
  if (!body || typeof body !== 'object') return out
  const record = body as Record<string, unknown>
  for (const kind of KINDS) {
    const list = record[kind]
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const { start_ms: startMs, end_ms: endMs } = item as { start_ms?: unknown; end_ms?: unknown }
      const opensFile = kind === 'intro' || kind === 'recap'
      const start = msToSeconds(startMs) ?? (opensFile ? 0 : null)
      if (start === null) continue
      const end = msToSeconds(endMs)
      if (end === null && opensFile) continue // an intro must say where it ends
      if (end !== null && end - start < 1) continue
      out[kind].push({ start, end })
    }
    out[kind].sort((a, b) => a.start - b.start)
  }
  return out
}

function cacheKey(q: SkipSegmentQuery): string {
  const bucket = q.durationS ? Math.round(q.durationS / DURATION_BUCKET_S) : 0
  return [q.mediaType, q.tmdbId, q.season ?? '', q.episode ?? '', bucket].join(':')
}

export function hasSegments(s: SkipSegments): boolean {
  return KINDS.some((k) => s[k].length > 0)
}

/** The segments for a film or an episode; none (never an error) when TheIntroDB has none or can't be reached. */
export async function findSkipSegments(q: SkipSegmentQuery): Promise<SkipSegments> {
  const key = cacheKey(q)
  const hit = await cache.skipSegments.get<SkipSegments>(key)
  if (hit) return hit

  const params = new URLSearchParams({ tmdb_id: String(q.tmdbId) })
  if (q.mediaType === 'tv') {
    params.set('season', String(q.season ?? 1))
    params.set('episode', String(q.episode ?? 1))
  }
  if (q.durationS && q.durationS > 0) params.set('duration_ms', String(Math.round(q.durationS * 1000)))

  try {
    const res = await fetch(`${API_BASE}?${params}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'StreamVault' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (res.status === 404) {
      await cache.skipSegments.set(key, NO_SEGMENTS, EMPTY_TTL_S)
      return NO_SEGMENTS
    }
    if (!res.ok) {
      logger.warn('Skip segments refused', { status: res.status, tmdbId: q.tmdbId })
      await cache.skipSegments.set(key, NO_SEGMENTS, REFUSED_TTL_S)
      return NO_SEGMENTS
    }
    const segments = parseSkipSegments(await res.json())
    await cache.skipSegments.set(key, segments, hasSegments(segments) ? FOUND_TTL_S : EMPTY_TTL_S)
    return segments
  } catch (err: unknown) {
    logger.warn('Skip segments lookup failed', { tmdbId: q.tmdbId, error: err instanceof Error ? err.message : String(err) })
    await cache.skipSegments.set(key, NO_SEGMENTS, REFUSED_TTL_S)
    return NO_SEGMENTS
  }
}
