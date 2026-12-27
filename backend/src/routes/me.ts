/**
 * The signed-in viewer's own account.
 *
 *   GET  /me/access   — what this viewer may use (Premium, suspended?)
 *   POST /me/profile  — the app sends the account's email and name after
 *                       sign-in, so the admin's Users panel can show who's who
 *   POST /me/session  — a token of ours, so the account stays signed in when
 *                       Auth0 ends the sign-in (lib/accountSession)
 *   POST /me/session/restore { idToken }
 *                     — the same for a device whose sign-in Auth0 has already
 *                       ended, by the ID token it still has (lib/auth0IdToken)
 *
 * All but the last need the account's token. The admin's TOTP session isn't an
 * account; the frontend knows an admin may use everything without asking.
 */

import { Router, Request, Response } from 'express'
import { requireUserAllowSuspended } from '../middleware/auth'
import { getUserId } from '../utils/auth'
import { ensureUser } from '../lib/ensureUser'
import { supabaseAdmin } from '../lib/supabase'
import { logger } from '../lib/logger'
import { accessAnswer, debridDownloadsAllowed, decidePremium, getUserAccess, isMissingSchema, isPremiumPausedForAll } from '../lib/userAccess'
import { sessionRateLimiter, strictRateLimiter } from '../cybersecurity/rateLimiter'
import { issueAccountSession } from '../lib/accountSession'
import { accountOfIdToken } from '../lib/auth0IdToken'
import { bearerToken, fillMissingProfile } from '../lib/accountProfile'
import { isAppRequest, isOutdatedApp } from '../lib/clientKind'
import { getPremiumPromo } from '../lib/premiumPromo'

const router = Router()

router.get('/access', requireUserAllowSuspended, async (req: Request, res: Response) => {
  const userId = getUserId(req)!
  const [access, pausedForAll, downloads, promo] = await Promise.all([
    getUserAccess(userId),
    isPremiumPausedForAll(),
    debridDownloadsAllowed(userId),
    getPremiumPromo(),
  ])
  const premium = decidePremium({
    admin: false,
    signedIn: true,
    access,
    pausedForAll,
    promo: promo.active,
    fromApp: isAppRequest(req),
    outdatedApp: isOutdatedApp(req),
  })
  // Asked at every app/site start: the moment to fill in who an account is, if we don't know (not waited for)
  void fillMissingProfile(userId, bearerToken(req.headers.authorization))
  res.set('Cache-Control', 'private, no-store')
  return res.json(accessAnswer(premium, access, downloads))
})

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/

/** Clean a display string: printable, single-spaced, capped. */
function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max)
  return text || null
}

router.post('/profile', strictRateLimiter, requireUserAllowSuspended, async (req: Request, res: Response) => {
  const userId = getUserId(req)!
  const body = (req.body ?? {}) as { email?: unknown; name?: unknown }
  const email = cleanText(body.email, 254)
  const name = cleanText(body.name, 120)
  if (email !== null && !EMAIL_RE.test(email)) return res.status(400).json({ error: 'Invalid email' })

  try {
    await ensureUser(userId)
    // Only what was sent: a device that doesn't know the email mustn't wipe the one we have
    const update: Record<string, string> = { lastSeenAt: new Date().toISOString() }
    if (email) update.email = email.toLowerCase()
    if (name) update.name = name
    const { error } = await supabaseAdmin.from('User').update(update).eq('id', userId)
    if (error && !isMissingSchema(error)) throw new Error(error.message)
    if (!email) await fillMissingProfile(userId, bearerToken(req.headers.authorization))
    return res.status(204).end()
  } catch (err: unknown) {
    logger.warn('Profile update failed', { error: err instanceof Error ? err.message : String(err) })
    return res.status(500).json({ error: 'Could not save profile' })
  }
})

router.post('/session', sessionRateLimiter, requireUserAllowSuspended, (req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store')
  return res.json(issueAccountSession(getUserId(req)!))
})

router.post('/session/restore', sessionRateLimiter, async (req: Request, res: Response) => {
  const { idToken } = (req.body ?? {}) as { idToken?: unknown }
  if (typeof idToken !== 'string' || idToken.length > 8192) return res.status(400).json({ error: 'idToken is required' })
  res.set('Cache-Control', 'no-store')
  let userId: string | null
  try {
    userId = await accountOfIdToken(idToken)
  } catch (err: unknown) {
    logger.warn("Could not read Auth0's keys", { error: err instanceof Error ? err.message : String(err) })
    return res.status(503).json({ error: 'Try again in a moment.' })
  }
  if (!userId) return res.status(401).json({ error: 'Your sign-in has run out.' })
  return res.json(issueAccountSession(userId))
})

export default router
