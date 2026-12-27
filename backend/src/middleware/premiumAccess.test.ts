import { afterAll, beforeAll, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import type { Server } from 'http'
import type { AddressInfo } from 'net'
import { issueAccountSession } from '../lib/accountSession'

process.env.ADMIN_TOTP_SECRET ||= 'test-totp-secret'
process.env.ADMIN_JWT_SECRET ||= 'test-jwt-secret'
process.env.SUPABASE_URL ||= 'http://supabase.invalid'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-key'

let supabaseAdmin: typeof import('../lib/supabase').supabaseAdmin
let userAccess: typeof import('../lib/userAccess')
let promo: typeof import('../lib/premiumPromo')
let server: Server
let realFrom: typeof supabaseAdmin.from

const DAY = 86_400_000
let promoRunning: boolean
let databaseDown: boolean
let account: { premiumAccess: string; suspendedAt: string | null }

/** The database: the free period's setting and one account, or an error for everything. */
const from = (table: string) => {
  const setting = { value: { startedAt: new Date(Date.now() - DAY).toISOString(), endsAt: new Date(Date.now() + DAY).toISOString() } }
  let key = ''
  const query = {
    select: () => query,
    // "Last seen", noted and not waited for
    update: () => ({ eq: async () => ({ error: null }) }),
    eq: (_column: string, value: string) => {
      key = value
      return query
    },
    maybeSingle: async () => {
      if (databaseDown) return { data: null, error: { message: 'fetch failed' } }
      if (table === 'User') return { data: account, error: null }
      return { data: key === promo.PROMO_KEY && promoRunning ? setting : null, error: null }
    },
  }
  return query
}

beforeAll(async () => {
  ;({ supabaseAdmin } = await import('../lib/supabase'))
  userAccess = await import('../lib/userAccess')
  promo = await import('../lib/premiumPromo')
  realFrom = supabaseAdmin.from
  const { requirePremiumAccess } = await import('./premiumAccess')
  const { default: express } = await import('express')
  const app = express()
  app.get('/film', requirePremiumAccess, (_req, res) => void res.json({ playing: true }))
  // As index.ts: a refused token carries its own status
  app.use((err: { status?: number }, _req: unknown, res: import('express').Response, _next: unknown) => void res.status(err.status ?? 500).json({}))
  server = app.listen(0)
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
})

beforeEach(() => {
  promoRunning = true
  databaseDown = false
  account = { premiumAccess: 'granted', suspendedAt: null }
  promo.__test.reset()
  userAccess.__test.accessCache.clear()
  supabaseAdmin.from = from as unknown as typeof realFrom
})
afterAll(() => {
  supabaseAdmin.from = realFrom
  promo.__test.reset()
  server.close()
})

/** The status of one call through the gate. */
async function ask({ token, app = true }: { token?: string; app?: boolean } = {}): Promise<number> {
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/film`, {
    headers: { ...(app ? { 'X-StreamVault-Client': 'app/4.0.0' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  })
  return res.status
}

describe('a sign-in that has run out', () => {
  it('plays as a guest does while Premium is free for everyone, in the app', async () => {
    expect(await ask()).toBe(200)
    expect(await ask({ token: 'a-token-nobody-can-verify' })).toBe(200)
  })

  it('is refused on the website, and once the free period is over', async () => {
    expect(await ask({ token: 'a-token-nobody-can-verify', app: false })).toBe(401)
    promoRunning = false
    expect(await ask({ token: 'a-token-nobody-can-verify' })).toBe(401)
  })
})

describe('an account signed in with a token of ours', () => {
  const ours = (daysAgo = 0) => {
    const at = Date.now() - daysAgo * DAY
    try {
      setSystemTime(new Date(at))
      return issueAccountSession('auth0|sam').token
    } finally {
      setSystemTime()
    }
  }

  it('is that account: Premium in the app when the admin granted it', async () => {
    promoRunning = false
    expect(await ask({ token: ours() })).toBe(200)
    expect(await ask({ token: ours(), app: false })).toBe(403)
    userAccess.__test.accessCache.clear()
    account = { premiumAccess: 'none', suspendedAt: null }
    expect(await ask({ token: ours() })).toBe(403)
  })

  it('is a guest once that has run out: it plays while Premium is free for everyone, in the app', async () => {
    expect(await ask({ token: ours(400) })).toBe(200)
    expect(await ask({ token: ours(400), app: false })).toBe(401)
  })

  it('... and is refused after that', async () => {
    promoRunning = false
    expect(await ask({ token: ours(400) })).toBe(401)
  })
})

describe('when the database does not answer', () => {
  it('an account keeps the access last read for it', async () => {
    expect(await userAccess.getUserAccess('auth0|member')).toEqual({ premiumAccess: 'granted', suspended: false })
    userAccess.__test.accessCache.get('auth0|member')!.at = 0
    databaseDown = true
    expect(await userAccess.getUserAccess('auth0|member')).toEqual({ premiumAccess: 'granted', suspended: false })
  })

  it('an account nothing is known of is "couldn’t tell", not "not approved"', async () => {
    databaseDown = true
    const access = await userAccess.getUserAccess('auth0|new')
    const decision = userAccess.decidePremium({ admin: false, signedIn: true, access, pausedForAll: false, fromApp: true })
    expect(userAccess.couldNotTell(decision, access)).toBe(true)
    expect(userAccess.accessAnswer(decision, access, false)).toEqual({ premium: false, premiumReason: 'not-approved', suspended: false, debridDownloads: false, unsure: true })
    // While Premium is free for everyone it doesn't matter
    expect(userAccess.decidePremium({ admin: false, signedIn: true, access, pausedForAll: false, fromApp: true, promo: true })).toBe('granted')
  })

  it('an account the admin really did not approve is still told so', async () => {
    account = { premiumAccess: 'none', suspendedAt: null }
    const access = await userAccess.getUserAccess('auth0|stranger')
    const decision = userAccess.decidePremium({ admin: false, signedIn: true, access, pausedForAll: false, fromApp: true })
    expect(decision).toBe('not-approved')
    expect(userAccess.couldNotTell(decision, access)).toBe(false)
    expect(userAccess.accessAnswer(decision, access, false)).toEqual({ premium: false, premiumReason: 'not-approved', suspended: false, debridDownloads: false })
  })
})
