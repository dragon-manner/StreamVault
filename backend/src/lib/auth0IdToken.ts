/**
 * Whose device this is, by the ID token Auth0 left on it.
 *
 * For a device whose saved sign-in Auth0 has ended before it had a token of
 * ours (lib/accountSession): all it still has is the last ID token, Auth0's
 * signed word on who signed in there. Its own few hours are over by then, so
 * it's taken for what it still proves (this device was signed in to this
 * account not long ago) and for one thing only: a token of ours in its place.
 * It never leaves the device otherwise, like the sign-in it stands in for.
 */

import { createPublicKey, type JsonWebKeyInput, type KeyObject } from 'node:crypto'
import jwt from 'jsonwebtoken'

/** Signed longer ago than this, it's too old to go by. */
const MAX_AGE_S = 90 * 24 * 60 * 60
/** A clock may be a little off. */
const CLOCK_S = 5 * 60
/** Auth0's keys hardly ever change; one we don't know is looked for again, but not all the time. */
const KEYS_KEPT_MS = 60 * 60_000
const LOOK_AGAIN_MS = 60_000

/** The site's and the app's Auth0 application. Public: it's in every copy of both (app/vite.config.ts). */
const CLIENT_ID = 'l9CtScPwZcvX8f7vSs96YyospYnE3P2Y'

let keys: { readAt: number; byId: Map<string, KeyObject> } | null = null

function issuer(): string | null {
  const base = process.env.AUTH0_ISSUER_BASE_URL?.trim().replace(/\/+$/, '')
  return base ? `${base}/` : null
}

async function readKeys(from: string): Promise<Map<string, KeyObject>> {
  const res = await fetch(`${from}.well-known/jwks.json`, { signal: AbortSignal.timeout(5000) })
  if (!res.ok) throw new Error(`Auth0's keys answered ${res.status}`)
  const { keys: found = [] } = (await res.json()) as { keys?: (JsonWebKeyInput['key'] & { kid?: string })[] }
  return new Map(found.flatMap((key) => (key.kid && key.kty === 'RSA' ? [[key.kid, createPublicKey({ key, format: 'jwk' })] as const] : [])))
}

async function keyNamed(id: string, from: string): Promise<KeyObject | undefined> {
  const age = keys ? Date.now() - keys.readAt : Infinity
  if (age > KEYS_KEPT_MS || (!keys!.byId.has(id) && age > LOOK_AGAIN_MS)) keys = { byId: await readKeys(from), readAt: Date.now() }
  return keys!.byId.get(id)
}

/**
 * The account the token names, or null when it isn't one of Auth0's for this
 * app, or too old. Throws when Auth0's keys can't be read: that says nothing
 * about the token.
 */
export async function accountOfIdToken(idToken: string): Promise<string | null> {
  const from = issuer()
  const header = jwt.decode(idToken, { complete: true })?.header
  if (!from || header?.alg !== 'RS256' || !header.kid) return null
  const key = await keyNamed(header.kid, from)
  if (!key) return null
  try {
    const { sub, iat } = jwt.verify(idToken, key, {
      algorithms: ['RS256'],
      issuer: from,
      audience: process.env.AUTH0_CLIENT_ID?.trim() || CLIENT_ID,
      ignoreExpiration: true,
    }) as jwt.JwtPayload
    const age = Date.now() / 1000 - (iat ?? 0)
    return sub && age < MAX_AGE_S && age > -CLOCK_S ? sub : null
  } catch {
    return null
  }
}

export function forgetAuth0KeysForTests(): void {
  keys = null
}
