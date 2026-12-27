import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { generateKeyPairSync, type KeyObject } from 'node:crypto'
import type { Server } from 'http'
import type { AddressInfo } from 'net'
import jwt from 'jsonwebtoken'

process.env.ADMIN_TOTP_SECRET ||= 'test-totp-secret'
process.env.ADMIN_JWT_SECRET ||= 'test-jwt-secret'
process.env.SUPABASE_URL ||= 'http://supabase.invalid'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-key'

const SAM = 'google-oauth2|sam'
const CLIENT = 'the-app'
const DAY_S = 24 * 60 * 60

const auth0Key = generateKeyPairSync('rsa', { modulusLength: 2048 })
const strangersKey = generateKeyPairSync('rsa', { modulusLength: 2048 })

let auth0: Server
let auth0Down = false
let server: Server
let issuer: string
let forgetAuth0Keys: () => void
let isAccount: (token: string) => string | null
const before = { issuer: process.env.AUTH0_ISSUER_BASE_URL, client: process.env.AUTH0_CLIENT_ID }

const portOf = (s: Server) => (s.address() as AddressInfo).port
const listening = (s: Server) => new Promise<void>((resolve) => s.once('listening', () => resolve()))

beforeAll(async () => {
  const { default: express } = await import('express')
  // Auth0's public keys
  const keys = express()
  keys.get('/.well-known/jwks.json', (_req, res) => {
    if (auth0Down) return void res.status(500).end()
    res.json({ keys: [{ ...auth0Key.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig', alg: 'RS256' }] })
  })
  auth0 = keys.listen(0)
  await listening(auth0)
  issuer = `http://127.0.0.1:${portOf(auth0)}/`
  // Read when a token is checked, not when the module loads: the sign-in check itself stays whatever it is here
  process.env.AUTH0_ISSUER_BASE_URL = issuer
  process.env.AUTH0_CLIENT_ID = CLIENT

  forgetAuth0Keys = (await import('../lib/auth0IdToken')).forgetAuth0KeysForTests
  isAccount = (await import('../lib/accountSession')).readAccountSession
  const { default: me } = await import('./me')
  const app = express()
  app.use(express.json())
  app.use('/me', me)
  app.use((err: { status?: number }, _req: unknown, res: import('express').Response, _next: unknown) => void res.status(err.status ?? 500).json({}))
  server = app.listen(0)
  await listening(server)
})
beforeEach(() => {
  auth0Down = false
  forgetAuth0Keys()
})
afterAll(() => {
  for (const [name, value] of [['AUTH0_ISSUER_BASE_URL', before.issuer], ['AUTH0_CLIENT_ID', before.client]] as const) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  auth0.close()
  server.close()
})

/** The ID token a device was left with: signed `daysAgo`, good for ten hours. */
function idToken(daysAgo: number, { key = auth0Key.privateKey as KeyObject, kid = 'k1', ...claims }: { key?: KeyObject; kid?: string; iss?: string; aud?: string } = {}): string {
  const iat = Math.floor(Date.now() / 1000) - daysAgo * DAY_S
  return jwt.sign({ sub: SAM, iss: issuer, aud: CLIENT, iat, exp: iat + 36_000, ...claims }, key, { algorithm: 'RS256', keyid: kid })
}
async function call(path: string, body?: unknown, token?: string) {
  const res = await fetch(`http://127.0.0.1:${portOf(server)}/me${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
  })
  return { status: res.status, body: (await res.json().catch(() => ({}))) as { token?: string; expiresAt?: string } }
}
const restore = (token: unknown) => call('/session/restore', { idToken: token })

describe('POST /me/session/restore', () => {
  it('gives a device whose sign-in Auth0 has ended a token of ours, for the account it was signed in to', async () => {
    const { status, body } = await restore(idToken(35))
    expect(status).toBe(200)
    expect(isAccount(body.token!)).toBe(SAM)
  })

  it("refuses one that isn't Auth0's, isn't for this app, or is too old", async () => {
    const hs = jwt.sign({ sub: SAM, iss: issuer, aud: CLIENT }, 'secret', { algorithm: 'HS256', keyid: 'k1' })
    const unsigned = `${Buffer.from('{"alg":"none","kid":"k1"}').toString('base64url')}.${idToken(1).split('.')[1]}.`
    for (const bad of [
      idToken(1, { key: strangersKey.privateKey }),
      idToken(1, { kid: 'k2' }),
      idToken(1, { iss: 'https://someone-else.auth0.com/' }),
      idToken(1, { aud: 'another-app' }),
      idToken(120),
      idToken(-3),
      hs,
      unsigned,
      'not-a-token',
      '',
    ]) {
      expect((await restore(bad)).status).toBe(401)
    }
    for (const nothing of [undefined, 42, { sub: SAM }, 'x'.repeat(9000)]) expect((await restore(nothing)).status).toBe(400)
  })

  it("asks to try again when Auth0's keys can't be read: that isn't a no", async () => {
    auth0Down = true
    expect((await restore(idToken(35))).status).toBe(503)
    auth0Down = false
    expect((await restore(idToken(35))).status).toBe(200)
  })
})

describe('POST /me/session', () => {
  it('renews it for the account that asks, and gives nobody else one', async () => {
    const first = (await restore(idToken(35))).body.token!
    const { status, body } = await call('/session', {}, first)
    expect(status).toBe(200)
    expect(isAccount(body.token!)).toBe(SAM)
    expect((await call('/session')).status).toBe(401)
    expect((await call('/session', {}, first.slice(0, -4) + 'AAAA')).status).toBe(401)
  })
})
