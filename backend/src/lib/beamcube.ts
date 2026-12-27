/**
 * Beamcube embed server integration (embed.beamcube.top).
 *
 * Beamcube exposes a public JSON availability endpoint alongside every embed
 * URL (just append `.json`), returning title metadata and quality (e.g. "4K").
 * Checking it through the backend gives both the website and the apps:
 *   - shared Redis/memory caching (no repeated calls per viewer or row),
 *   - in-flight deduplication when several requests check the same title,
 *   - strict input validation against a fixed origin (no SSRF), and
 *   - a single helper for constructing embed URLs with player options.
 *
 * Supported addresses:
 *   movie: https://embed.beamcube.top/embed/movie/{tmdbOrImdbId}
 *   tv:    https://embed.beamcube.top/embed/tv/{tmdbOrImdbId}/{season}/{episode}
 *   anime: https://embed.beamcube.top/embed/anime/{anilistId}/{episode}
 */

import * as cache from '../services/cache'
import { logger } from './logger'

export const BEAMCUBE_ORIGIN = 'https://embed.beamcube.top'

const REQUEST_TIMEOUT_MS = Number(process.env.BEAMCUBE_TIMEOUT_MS || 5000)
const AVAILABLE_TTL_S = 60 * 60 // 1 hour
const UNAVAILABLE_TTL_S = 5 * 60 // 5 minutes (new titles/episodes appear quickly)
const ERROR_TTL_S = 60 // 1 minute backoff on upstream failures
const BATCH_CONCURRENCY = 4

export const MAX_BATCH_SIZE = 12

const POSITIVE_INT_ID_RE = /^[1-9]\d{0,9}$/
const IMDB_ID_RE = /^tt\d{5,10}$/
const HEX_COLOR_RE = /^[0-9a-fA-F]{6}$/
const SUB_LANG_RE = /^(off|[a-z]{2,3}(?:-[A-Za-z0-9]{2,4})?)$/

export type BeamcubeMediaType = 'movie' | 'tv' | 'anime'

export interface BeamcubeOptions {
  autoplay?: boolean
  start?: number
  sub?: string
  color?: string
  next?: boolean
  episodes?: boolean
}

export interface BeamcubeTarget {
  type: BeamcubeMediaType
  id: string
  season?: number
  episode?: number
}

export interface BeamcubeCheckResult {
  available: boolean
  type: BeamcubeMediaType
  embedUrl: string
  title?: string
  year?: number
  tmdb?: number
  imdb?: string
  anilist?: number
  season?: number
  episode?: number
  quality?: string
  added?: number
  error?: string
  /** True when the lookup failed due to a network/upstream error rather than a definitive "not found". */
  transient?: boolean
}

function parsePositiveInt(value: unknown, min: number, max: number): number | undefined {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= min && value <= max ? value : undefined
  }
  if (typeof value === 'string' && /^\d{1,5}$/.test(value)) {
    const n = Number(value)
    return n >= min && n <= max ? n : undefined
  }
  return undefined
}

function parseBoolOption(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  if (value === '1' || value === 'true') return true
  if (value === '0' || value === 'false') return false
  return undefined
}

/** Validate a Beamcube target from query/body input. Pure. */
export function parseBeamcubeTarget(raw: {
  type?: unknown
  id?: unknown
  season?: unknown
  episode?: unknown
}): BeamcubeTarget | { error: string } {
  const type = raw.type
  if (type !== 'movie' && type !== 'tv' && type !== 'anime') {
    return { error: 'type must be movie, tv, or anime' }
  }

  const id = typeof raw.id === 'string' ? raw.id.trim() : typeof raw.id === 'number' ? String(raw.id) : ''
  if (!id) return { error: 'id is required' }

  if (type === 'anime') {
    if (!POSITIVE_INT_ID_RE.test(id)) return { error: 'id must be a positive AniList integer id for anime' }
    const episode = raw.episode === undefined ? 1 : parsePositiveInt(raw.episode, 1, 5000)
    if (episode === undefined) return { error: 'episode must be an integer between 1 and 5000' }
    return { type, id, episode }
  }

  if (!POSITIVE_INT_ID_RE.test(id) && !IMDB_ID_RE.test(id)) {
    return { error: 'id must be a positive TMDB id or an IMDb id (e.g. tt0137523)' }
  }

  if (type === 'tv') {
    const season = raw.season === undefined ? 1 : parsePositiveInt(raw.season, 0, 200)
    const episode = raw.episode === undefined ? 1 : parsePositiveInt(raw.episode, 1, 5000)
    if (season === undefined) return { error: 'season must be an integer between 0 and 200' }
    if (episode === undefined) return { error: 'episode must be an integer between 1 and 5000' }
    return { type, id, season, episode }
  }

  return { type, id }
}

/** Validate optional Beamcube iframe query options. Pure. */
export function parseBeamcubeOptions(raw: Record<string, unknown>): BeamcubeOptions {
  const opts: BeamcubeOptions = {}
  const autoplay = parseBoolOption(raw.autoplay)
  if (autoplay !== undefined) opts.autoplay = autoplay

  const next = parseBoolOption(raw.next)
  if (next !== undefined) opts.next = next

  const episodes = parseBoolOption(raw.episodes)
  if (episodes !== undefined) opts.episodes = episodes

  if (raw.start !== undefined) {
    const n = typeof raw.start === 'number' ? raw.start : typeof raw.start === 'string' && /^\d{1,6}$/.test(raw.start) ? Number(raw.start) : NaN
    if (Number.isInteger(n) && n >= 0 && n <= 86_400) opts.start = n
  }

  if (typeof raw.sub === 'string') {
    const sub = raw.sub.trim()
    if (SUB_LANG_RE.test(sub)) opts.sub = sub
  }

  if (typeof raw.color === 'string') {
    const color = raw.color.trim().replace(/^#/, '')
    if (HEX_COLOR_RE.test(color)) opts.color = color.toLowerCase()
  }

  return opts
}

/**
 * Build the canonical Beamcube embed path without query params. Each part is
 * escaped here as well as checked by parseBeamcubeTarget: whatever a caller
 * passes, it can only ever name a title on Beamcube, not another address.
 */
export function buildBeamcubeEmbedPath(target: BeamcubeTarget): string {
  const id = encodeURIComponent(target.id)
  const season = encodeURIComponent(target.season ?? 1)
  const episode = encodeURIComponent(target.episode ?? 1)
  if (target.type === 'movie') return `/embed/movie/${id}`
  if (target.type === 'tv') return `/embed/tv/${id}/${season}/${episode}`
  return `/embed/anime/${id}/${episode}`
}

/** Build a Beamcube embed URL with validated player query options. */
export function buildBeamcubeEmbedUrl(target: BeamcubeTarget, options?: BeamcubeOptions): string {
  const base = `${BEAMCUBE_ORIGIN}${buildBeamcubeEmbedPath(target)}`
  if (!options) return base

  const params = new URLSearchParams()
  if (options.autoplay !== undefined) params.set('autoplay', options.autoplay ? '1' : '0')
  if (options.start !== undefined && options.start > 0) params.set('start', String(options.start))
  if (options.sub !== undefined) params.set('sub', options.sub)
  if (options.color !== undefined) params.set('color', options.color)
  if (options.next !== undefined) params.set('next', options.next ? '1' : '0')
  if (options.episodes !== undefined) params.set('episodes', options.episodes ? '1' : '0')

  const qs = params.toString()
  return qs ? `${base}?${qs}` : base
}

/** Normalize Beamcube's `.json` response into our typed shape. Pure. */
export function normalizeBeamcubePayload(target: BeamcubeTarget, payload: unknown): BeamcubeCheckResult {
  const embedUrl = buildBeamcubeEmbedUrl(target)
  if (!payload || typeof payload !== 'object') {
    return { available: false, type: target.type, embedUrl, error: 'Invalid response from Beamcube', transient: true }
  }
  const data = payload as Record<string, unknown>
  if (data.available !== true) {
    return {
      available: false,
      type: target.type,
      embedUrl,
      error: typeof data.error === 'string' && data.error.trim() ? data.error.trim().slice(0, 200) : 'Title not available',
    }
  }

  const out: BeamcubeCheckResult = {
    available: true,
    type: target.type,
    embedUrl,
  }
  if (typeof data.title === 'string' && data.title.trim()) out.title = data.title.trim()
  if (typeof data.year === 'number' && Number.isFinite(data.year)) out.year = data.year
  if (typeof data.tmdb === 'number' && Number.isInteger(data.tmdb)) out.tmdb = data.tmdb
  if (typeof data.imdb === 'string' && data.imdb.trim()) out.imdb = data.imdb.trim()
  if (typeof data.anilist === 'number' && Number.isInteger(data.anilist)) out.anilist = data.anilist
  if (typeof data.season === 'number' && Number.isInteger(data.season)) out.season = data.season
  if (typeof data.episode === 'number' && Number.isInteger(data.episode)) out.episode = data.episode
  if (typeof data.quality === 'string' && data.quality.trim()) out.quality = data.quality.trim()
  if (typeof data.added === 'number' && Number.isFinite(data.added)) out.added = data.added
  return out
}

function targetCacheKey(target: BeamcubeTarget): string {
  return [target.type, target.id.toLowerCase(), target.season ?? '', target.episode ?? ''].join(':')
}

const inflightChecks = new Map<string, Promise<BeamcubeCheckResult>>()

/**
 * Check whether a movie, TV episode, or anime episode is available on Beamcube.
 * Always resolves (never throws) with a normalized result carrying `embedUrl`.
 * Option query params are appended after cache lookup so callers share one cache entry.
 */
export async function checkBeamcubeAvailability(
  target: BeamcubeTarget,
  options?: BeamcubeOptions
): Promise<BeamcubeCheckResult> {
  const key = targetCacheKey(target)
  const withEmbedUrl = (result: BeamcubeCheckResult): BeamcubeCheckResult =>
    options ? { ...result, embedUrl: buildBeamcubeEmbedUrl(target, options) } : result

  const cached = await cache.beamcube.get<BeamcubeCheckResult>(key)
  if (cached) return withEmbedUrl(cached)

  let pending = inflightChecks.get(key)
  if (!pending) {
    pending = fetchBeamcubeJson(target, key).finally(() => inflightChecks.delete(key))
    inflightChecks.set(key, pending)
  }

  return withEmbedUrl(await pending)
}

async function fetchBeamcubeJson(target: BeamcubeTarget, key: string): Promise<BeamcubeCheckResult> {
  const embedUrl = buildBeamcubeEmbedUrl(target)
  const jsonUrl = `${embedUrl}.json`

  try {
    const res = await fetch(jsonUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'StreamVault/1.0' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })

    if (res.status === 404) {
      const missing: BeamcubeCheckResult = { available: false, type: target.type, embedUrl, error: 'Title not found' }
      await cache.beamcube.set(key, missing, UNAVAILABLE_TTL_S)
      return missing
    }

    if (!res.ok) {
      logger.warn('Beamcube availability check returned error status', { status: res.status, path: buildBeamcubeEmbedPath(target) })
      const errResult: BeamcubeCheckResult = {
        available: false,
        type: target.type,
        embedUrl,
        error: `Beamcube returned HTTP ${res.status}`,
        transient: true,
      }
      await cache.beamcube.set(key, errResult, ERROR_TTL_S)
      return errResult
    }

    const result = normalizeBeamcubePayload(target, await res.json())
    const ttl = result.available ? AVAILABLE_TTL_S : result.transient ? ERROR_TTL_S : UNAVAILABLE_TTL_S
    await cache.beamcube.set(key, result, ttl)
    return result
  } catch (err: unknown) {
    logger.warn('Beamcube availability check failed', {
      path: buildBeamcubeEmbedPath(target),
      error: err instanceof Error ? err.message : String(err),
    })
    const errResult: BeamcubeCheckResult = {
      available: false,
      type: target.type,
      embedUrl,
      error: 'Could not reach Beamcube',
      transient: true,
    }
    await cache.beamcube.set(key, errResult, ERROR_TTL_S)
    return errResult
  }
}

/** Check multiple Beamcube targets with bounded concurrency, preserving input order. */
export async function checkBeamcubeBatch(targets: BeamcubeTarget[]): Promise<BeamcubeCheckResult[]> {
  const results = new Array<BeamcubeCheckResult>(targets.length)
  let nextIndex = 0

  async function worker() {
    while (nextIndex < targets.length) {
      const idx = nextIndex++
      results[idx] = await checkBeamcubeAvailability(targets[idx])
    }
  }

  const workers = Array.from({ length: Math.min(BATCH_CONCURRENCY, targets.length) }, () => worker())
  await Promise.all(workers)
  return results
}

/** Clear in-flight tracking (and cache entries via caller if needed) — tests only. */
export function resetBeamcubeForTests(): void {
  inflightChecks.clear()
}
