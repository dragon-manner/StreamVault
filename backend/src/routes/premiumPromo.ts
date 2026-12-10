/**
 * GET /premium/promo — public: is ⚡ Premium free for everyone right now, and
 * until when. The app asks it to unlock Premium for guests and to show its
 * "free for N days" notice; the website, to say Premium is free in the app.
 * The admin sets it (PUT /admin/settings/premium-promo); see lib/premiumPromo.
 */

import { Router, Request, Response } from 'express'
import { getPremiumPromo } from '../lib/premiumPromo'

const router = Router()

router.get('/promo', async (_req: Request, res: Response) => {
  const promo = await getPremiumPromo()
  // Short: a stopped period should reach the app within a minute
  res.set('Cache-Control', 'public, max-age=30')
  return res.json(promo)
})

export default router
