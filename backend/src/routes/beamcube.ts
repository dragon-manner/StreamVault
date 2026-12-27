/**
 * Beamcube embed server routes.
 *
 *   GET  /beamcube/check?type=movie|tv|anime&id=...[&season=&episode=&autoplay=&start=&sub=&color=&next=&episodes=]
 *   POST /beamcube/check-batch   { items: [{ type, id, season?, episode? }] }
 *
 * Public metadata routes — Beamcube's own `.json` availability endpoint is
 * public and carries no secrets. Caching and singleflight live in lib/beamcube.
 */

import { Router, Request, Response } from 'express'
import {
  checkBeamcubeAvailability,
  checkBeamcubeBatch,
  MAX_BATCH_SIZE,
  parseBeamcubeOptions,
  parseBeamcubeTarget,
  type BeamcubeTarget,
} from '../lib/beamcube'

const router = Router()

router.get('/check', async (req: Request, res: Response) => {
  const target = parseBeamcubeTarget({
    type: req.query.type,
    id: req.query.id,
    season: req.query.season,
    episode: req.query.episode,
  })
  if ('error' in target) {
    return res.status(400).json({ error: target.error })
  }

  const options = parseBeamcubeOptions(req.query as Record<string, unknown>)
  const result = await checkBeamcubeAvailability(target, options)

  if (result.transient) {
    res.setHeader('Cache-Control', 'no-store')
  } else if (result.available) {
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600')
  } else {
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300')
  }

  return res.json(result)
})

router.post('/check-batch', async (req: Request, res: Response) => {
  const items = (req.body as { items?: unknown } | null)?.items
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'items must be a non-empty array' })
  }
  if (items.length > MAX_BATCH_SIZE) {
    return res.status(400).json({ error: `items must contain at most ${MAX_BATCH_SIZE} entries` })
  }

  const validTargets: BeamcubeTarget[] = []
  const slots: Array<number | { error: string }> = []

  for (const raw of items) {
    const parsed = parseBeamcubeTarget(
      raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    )
    if ('error' in parsed) {
      slots.push({ error: parsed.error })
    } else {
      slots.push(validTargets.length)
      validTargets.push(parsed)
    }
  }

  const checked = validTargets.length > 0 ? await checkBeamcubeBatch(validTargets) : []
  const results = slots.map((slot) => (typeof slot === 'number' ? checked[slot] : { available: false, error: slot.error }))

  const anyTransient = results.some((r) => 'transient' in r && r.transient)
  res.setHeader('Cache-Control', anyTransient ? 'no-store' : 'public, max-age=180, stale-while-revalidate=900')
  return res.json({ results })
})

export default router
