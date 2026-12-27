/**
 * StreamVault's own sign-in for an account that Auth0 has signed in.
 *
 * Auth0 ends every saved sign-in after a set time, however much it's used (30
 * days unless its settings say otherwise), and at once when a renewal gets lost
 * on a bad connection. The app went on showing the account while nothing of it
 * worked, until its owner signed in again. They shouldn't have to: so a device
 * that Auth0 signed in gets a token of ours too, renewed whenever the app or
 * the site opens. Auth0 says who someone is once, not every month.
 *
 * It opens what the Auth0 token opens for that one account (its lists, its
 * Premium), and nothing of the admin's: another key, another audience. There is
 * no list of the ones given out. Suspending an account refuses it whatever
 * token it brings, and a new ADMIN_JWT_SECRET ends all of them.
 */

import { createHmac } from 'node:crypto'
import jwt from 'jsonwebtoken'

/** A device that isn't used for this long has to sign in again. */
const LASTS_S = 365 * 24 * 60 * 60
const ISSUER = 'streamvault'
const AUDIENCE = 'streamvault-account'

/** A key of its own, made from the admin's secret: neither kind of token passes for the other. */
function signingKey(): Buffer {
  const secret = process.env.ADMIN_JWT_SECRET
  if (!secret) throw new Error('ADMIN_JWT_SECRET environment variable is required')
  return createHmac('sha256', secret).update('account-session:v1').digest()
}

export interface AccountSession {
  token: string
  /** ISO time. */
  expiresAt: string
}

export function issueAccountSession(userId: string): AccountSession {
  const token = jwt.sign({}, signingKey(), { algorithm: 'HS256', subject: userId, issuer: ISSUER, audience: AUDIENCE, expiresIn: LASTS_S })
  return { token, expiresAt: new Date(Date.now() + LASTS_S * 1000).toISOString() }
}

/** The account a token of ours was given to. Null for any other token, and for one that has run out. */
export function readAccountSession(token: string): string | null {
  try {
    const { sub } = jwt.verify(token, signingKey(), { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE }) as jwt.JwtPayload
    return sub || null
  } catch {
    return null
  }
}

/** One of ours, still good or not. It isn't the admin's, and it's never shown to Auth0. */
export function isAccountSession(token: string): boolean {
  const payload = jwt.decode(token)
  return typeof payload === 'object' && payload?.aud === AUDIENCE
}
