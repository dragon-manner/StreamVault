import { Router } from 'express'
import { supabaseAdmin } from '../lib/supabase'
import { requireUser } from '../middleware/auth'
import { ensureUser } from '../lib/ensureUser'
import { updateOrInsert } from '../lib/updateOrInsert'

const router = Router()

router.get('/', requireUser, async (req, res) => {
  const userId = (req as unknown as { auth?: { payload: { sub: string } } }).auth?.payload?.sub
  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized' })
  }

  // Provision User row for brand-new accounts (prevents FK constraint errors)
  await ensureUser(userId)

  // Never from a cache: a list read while a save was on its way used to be kept
  // for five minutes, and showed the viewer a place they had moved on from.
  const { data, error } = await supabaseAdmin
    .from('ContinueWatching')
    .select('*')
    .eq('userId', userId)
    .order('updatedAt', { ascending: false })
    .limit(20)

  if (error) {
    console.error('Continue watching fetch error:', error)
    return res.status(500).json({ error: 'Server error' })
  }

  res.setHeader('Cache-Control', 'no-store')
  res.json(data || [])
})

router.post('/', requireUser, async (req, res) => {
  const userId = (req as unknown as { auth?: { payload: { sub: string } } }).auth?.payload?.sub
  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized' })
  }

  // Provision User row for brand-new accounts (prevents FK constraint errors)
  await ensureUser(userId)

  const { tmdbId, mediaType, season, episode, progress, server } = req.body

  // Input validation
  const parsedTmdbId = Number(tmdbId)
  if (!Number.isInteger(parsedTmdbId) || parsedTmdbId <= 0) {
    return res.status(400).json({ error: 'Invalid tmdbId: must be a positive integer' })
  }

  if (mediaType !== 'movie' && mediaType !== 'tv') {
    return res.status(400).json({ error: 'Invalid mediaType: must be "movie" or "tv"' })
  }

  if (typeof progress !== 'number' || progress < 0 || progress > 1) {
    return res.status(400).json({ error: 'Invalid progress: must be a number between 0 and 1' })
  }

  // Sanitize server field: allow only known provider keys (alphanumeric + underscore, max 50 chars)
  const sanitizedServer = (typeof server === 'string' && /^[a-z0-9_]{1,50}$/.test(server))
    ? server
    : null

  // Validate season and episode are positive integers if provided
  if (season !== undefined && season !== null) {
    const parsedSeason = Number(season)
    if (!Number.isInteger(parsedSeason) || parsedSeason <= 0 || parsedSeason > 1000) {
      return res.status(400).json({ error: 'Invalid season: must be a positive integer' })
    }
  }
  if (episode !== undefined && episode !== null) {
    const parsedEpisode = Number(episode)
    if (!Number.isInteger(parsedEpisode) || parsedEpisode <= 0 || parsedEpisode > 10000) {
      return res.status(400).json({ error: 'Invalid episode: must be a positive integer' })
    }
  }

  const place = {
    season: season ?? null,
    episode: episode ?? null,
    progress,
    server: sanitizedServer,
    updatedAt: new Date().toISOString(),
  }
  const { data, error } = await updateOrInsert(
    () =>
      supabaseAdmin
        .from('ContinueWatching')
        .update(place)
        .eq('userId', userId)
        .eq('tmdbId', parsedTmdbId)
        .eq('mediaType', mediaType)
        .select(),
    () =>
      supabaseAdmin
        .from('ContinueWatching')
        .insert({ userId, tmdbId: parsedTmdbId, mediaType, ...place })
        .select()
  )
  if (error) {
    console.error('Continue watching save error:', error)
    return res.status(500).json({ error: 'Server error' })
  }

  res.json(data?.[0] ?? null)
})

router.delete('/:tmdbId/:mediaType', requireUser, async (req, res) => {
  const userId = (req as unknown as { auth?: { payload: { sub: string } } }).auth?.payload?.sub
  const tmdbId = Number(req.params.tmdbId)
  const mediaType = req.params.mediaType

  if (!userId || !tmdbId || !mediaType) {
    return res.status(400).json({ error: 'Invalid request' })
  }

  const { error } = await supabaseAdmin
    .from('ContinueWatching')
    .delete()
    .eq('userId', userId)
    .eq('tmdbId', tmdbId)
    .eq('mediaType', mediaType)

  if (error) {
    console.error('Continue watching delete error:', error)
    return res.status(500).json({ error: 'Server error' })
  }

  res.json({ success: true })
})

router.get('/:tmdbId/:mediaType', requireUser, async (req, res) => {
  const userId = (req as unknown as { auth?: { payload: { sub: string } } }).auth?.payload?.sub
  const tmdbId = Number(req.params.tmdbId)
  const mediaType = req.params.mediaType

  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized' })
  }

  if (!tmdbId || (mediaType !== 'movie' && mediaType !== 'tv')) {
    return res.status(400).json({ error: 'Invalid parameters' })
  }

  // Provision User row for brand-new accounts
  await ensureUser(userId)

  const { data, error } = await supabaseAdmin
    .from('ContinueWatching')
    .select('*')
    .eq('userId', userId)
    .eq('tmdbId', tmdbId)
    .eq('mediaType', mediaType)
    .order('updatedAt', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error('Continue watching fetch single item error:', error)
    return res.status(500).json({ error: 'Server error' })
  }

  return res.json(data || null)
})

export default router
