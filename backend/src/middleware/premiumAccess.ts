import { Request, Response, NextFunction, RequestHandler } from 'express'
import jwt from 'jsonwebtoken'
import { verifyAdminToken } from '../admin/auth'
import { checkJwt } from './auth'
import { getUserId } from '../utils/auth'
import { isAppRequest, isOutdatedApp } from '../lib/clientKind'
import { couldNotTell, decidePremium, getUserAccess, isPremiumPausedForAll, touchUser, type PremiumDecision } from '../lib/userAccess'
import { getPremiumPromo } from '../lib/premiumPromo'
import { isAccountSession } from '../lib/accountSession'

/** What a refused viewer is told, by reason — the player shows the `code`'s own screen. */
const REFUSALS: Record<Exclude<PremiumDecision, 'granted'>, { status: number; error: string }> = {
  'sign-in-required': { status: 401, error: 'Premium needs an approved account or the admin sign-in.' },
  'not-approved': { status: 403, error: "Your account doesn't have Premium access." },
  paused: { status: 403, error: 'Your Premium access is paused.' },
  'paused-for-all': { status: 403, error: 'Premium is paused right now.' },
  suspended: { status: 403, error: 'This account has been suspended.' },
  'app-only': { status: 403, error: 'Your Premium plays in the StreamVault app — open it there.' },
  'update-required': { status: 403, error: 'Update the StreamVault app to keep using Premium.' },
}

/**
 * A guest (no sign-in) plays only while Premium is free for everyone, and
 * only from the app. If the settings can't be read, a guest is refused.
 */
async function guestDecision(req: Request): Promise<PremiumDecision> {
  // Not the app (the website, a script): never, whatever the settings say — no lookup needed
  if (!isAppRequest(req)) return 'sign-in-required'
  try {
    const [promo, pausedForAll] = await Promise.all([getPremiumPromo(), isPremiumPausedForAll()])
    return decidePremium({
      admin: false,
      signedIn: false,
      pausedForAll,
      promo: promo.active,
      fromApp: isAppRequest(req),
      outdatedApp: isOutdatedApp(req),
    })
  } catch {
    return 'sign-in-required'
  }
}

function refuse(res: Response, decision: Exclude<PremiumDecision, 'granted'>) {
  const { status, error } = REFUSALS[decision]
  return res.status(status).json({ error, code: `premium_${decision.replace(/-/g, '_')}` })
}

/** The database didn't say whether this account has Premium: not a "no". */
const CHECK_FAILED = { error: "Couldn't check your Premium access just now. Try again in a moment.", code: 'premium_check_failed' } as const

/**
 * The ⚡ Premium gate: the admin (TOTP sign-in) always; otherwise a signed-in
 * account the admin granted Premium in the dashboard, while it isn't paused,
 * suspended, or Premium paused for everyone — and only from the app. While
 * Premium is free for everyone (lib/premiumPromo), anyone in the app passes,
 * with or without an account — so a sign-in that has run out doesn't keep a
 * member out of what a guest has. See lib/userAccess and lib/clientKind.
 */
export const requirePremiumAccess: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) {
    void guestDecision(req).then((decision) => (decision === 'granted' ? next() : refuse(res, decision)))
    return
  }
  const token = header.slice('Bearer '.length).trim()

  const admin = verifyAdminToken(token)
  if (admin) {
    req.admin = admin
    return next()
  }
  // An HS256 token that failed admin verification (expired, rotated secret)
  // can't be an Auth0 token either; Auth0's verifier would throw on it. An
  // account's token of ours is one too, and isn't the admin's.
  const alg = jwt.decode(token, { complete: true })?.header?.alg
  if (alg && /^HS(256|384|512)$/.test(alg) && !isAccountSession(token)) {
    return res.status(401).json({ error: 'Your admin session has expired. Sign in again.', code: 'admin_session_expired' })
  }

  checkJwt(req, res, (err?: unknown) => {
    const userId = err ? undefined : getUserId(req)
    if (!userId) {
      void guestDecision(req).then((decision) => (decision === 'granted' ? next() : err ? next(err) : refuse(res, 'sign-in-required')))
      return
    }
    touchUser(userId)
    Promise.all([getUserAccess(userId), isPremiumPausedForAll(), getPremiumPromo()]).then(([access, pausedForAll, promo]) => {
      const decision = decidePremium({
        admin: false,
        signedIn: true,
        access,
        pausedForAll,
        promo: promo.active,
        fromApp: isAppRequest(req),
        outdatedApp: isOutdatedApp(req),
      })
      if (decision === 'granted') return next()
      if (couldNotTell(decision, access)) return res.status(503).json(CHECK_FAILED)
      return refuse(res, decision)
    }, next)
  })
}
