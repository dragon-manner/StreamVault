/**
 * Skip times for the Premium players: intro, recap, credits, preview.
 *
 *   GET /skip-segments/:type/:tmdbId[?season=&episode=][&duration=<seconds>]
 *
 * Public, like /releases: the segments are TheIntroDB's community data, asked
 * through here because it sends no CORS header, and cached here so a title
 * costs one upstream read a week however many watch it (lib/skipSegments).
 * Never an error for a title nobody timed: empty lists.
 */

import { Router, Request, Response } from 'express'
import { findSkipSegments, type SkipSegmentQuery } from '../lib/skipSegments'

const router = Router()

function intIn(value: unknown, min: number, max: number): number | undefined {
  const n = typeof value === 'string' && /^\d{1,9}$/.test(value) ? parseInt(value, 10) : NaN
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined
}

/** The request's film or episode, or what's wrong with it. */
export function parseSkipSegmentQuery(params: Request['params'], query: Request['query']): SkipSegmentQuery | { error: string } {
  const mediaType = params.type === 'movie' || params.type === 'tv' ? params.type : null
  if (!mediaType) return { error: 'type must be movie or tv' }
  const tmdbId = intIn(params.tmdbId, 1, 100_000_000)
  if (!tmdbId) return { error: 'tmdbId must be a TMDB id' }
  const season = intIn(query.season, 0, 999)
  const episode = intIn(query.episode, 0, 9999)
  if (mediaType === 'tv' && (season === undefined || episode === undefined)) return { error: 'season and episode are required for tv' }
  const duration = typeof query.duration === 'string' ? Number(query.duration) : NaN
  return {
    tmdbId,
    mediaType,
    season: mediaType === 'tv' ? season : undefined,
    episode: mediaType === 'tv' ? episode : undefined,
    // A file's length, up to 10 hours; anything else is left out
    durationS: Number.isFinite(duration) && duration > 0 && duration <= 36_000 ? Math.round(duration) : undefined,
  }
}

router.get('/:type/:tmdbId', async (req: Request, res: Response) => {
  const q = parseSkipSegmentQuery(req.params, req.query)
  if ('error' in q) return res.status(400).json({ error: q.error })
  const data = await findSkipSegments(q)
  res.set('Cache-Control', 'public, max-age=3600')
  return res.json({ data })
})

export default router
