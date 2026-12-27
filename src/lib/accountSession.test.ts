import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { accountToken, forgetAccountSession, renewAccountSession, type SignedIn, type TokenOptions } from './accountSession'

const real = { fetch: globalThis.fetch, storage: globalThis.localStorage }
const KEY = 'sv:account-session'
const kept = new Map<string, string>()
const session = () => JSON.parse(kept.get(KEY) ?? 'null') as { sub: string; token: string; at: number; over?: string } | null

/** What Auth0 does when its token is asked for: give the one here, renew it, or refuse. */
let auth0: { here: string | null; renews: string | Error; asked: number }
let idToken: string | undefined
/** The backend: what each route answers, and what it was asked with. */
let backend: { session: number; restore: number; asked: string[]; given: number }

const over = () => Object.assign(new Error('Unknown or invalid refresh token.'), { error: 'invalid_grant' })
const sam: SignedIn = {
  sub: 'auth0|sam',
  auth0Token: async (options?: TokenOptions) => {
    if (options?.cacheMode === 'cache-only') return auth0.here ?? undefined
    if (auth0.here && options?.cacheMode !== 'off') return auth0.here
    auth0.asked++
    if (auth0.renews instanceof Error) throw auth0.renews
    return (auth0.here = auth0.renews)
  },
  idToken: async () => idToken,
}

beforeEach(() => {
  kept.clear()
  globalThis.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } as unknown as Storage
  forgetAccountSession()
  auth0 = { here: 'auth0-token', renews: 'auth0-token-2', asked: 0 }
  idToken = 'signed-by-auth0'
  backend = { session: 200, restore: 200, asked: [], given: 0 }
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    const restoring = String(input).endsWith('/me/session/restore')
    backend.asked.push(restoring ? `restore ${(JSON.parse(String(init.body)) as { idToken: string }).idToken}` : `session ${(init.headers as Record<string, string>).Authorization}`)
    const status = restoring ? backend.restore : backend.session
    if (status === 0) throw new TypeError('Failed to fetch')
    return status === 200 ? Response.json({ token: `ours-${++backend.given}` }) : new Response('{}', { status })
  }) as unknown as typeof fetch
})
afterEach(() => {
  globalThis.fetch = real.fetch
  globalThis.localStorage = real.storage
})

/** Auth0 has ended the sign-in: nothing of it left here, and it won't give more. */
const ended = () => (auth0 = { here: null, renews: over(), asked: 0 })

describe('an account Auth0 still signs in', () => {
  it('uses its token, and gets one of ours to go on with, once a day', async () => {
    await renewAccountSession(sam)
    expect(backend.asked).toEqual(['session Bearer auth0-token'])
    expect(session()).toMatchObject({ sub: sam.sub, token: 'ours-1' })
    expect(await accountToken(sam)).toBe('auth0-token')
    await renewAccountSession(sam)
    expect(backend.asked).toHaveLength(1)
    kept.set(KEY, JSON.stringify({ ...session(), at: Date.now() - 25 * 60 * 60 * 1000 }))
    await renewAccountSession(sam)
    expect(session()?.token).toBe('ours-2')
  })

  it('loses nothing when ours can’t be had', async () => {
    for (const status of [0, 404, 429, 500]) {
      backend.session = status
      await renewAccountSession(sam)
      expect(session()).toBeNull()
      expect(await accountToken(sam)).toBe('auth0-token')
    }
  })
})

describe('once Auth0 has ended the sign-in', () => {
  it('goes on with ours, without asking Auth0 every time', async () => {
    await renewAccountSession(sam)
    ended()
    for (let i = 0; i < 3; i++) expect(await accountToken(sam)).toBe('ours-1')
    expect(auth0.asked).toBe(1)
    expect(backend.asked).toHaveLength(1)
  })

  it('renews ours with ours', async () => {
    await renewAccountSession(sam)
    ended()
    await accountToken(sam)
    kept.set(KEY, JSON.stringify({ ...session(), at: Date.now() - 25 * 60 * 60 * 1000 }))
    await renewAccountSession(sam)
    expect(backend.asked.at(-1)).toBe('session Bearer ours-1')
    expect(await accountToken(sam)).toBe('ours-2')
    expect(auth0.asked).toBe(1)
  })

  it('gets one for the ID token it was left with, asked for once however many need it', async () => {
    ended()
    expect(await Promise.all([accountToken(sam), accountToken(sam), accountToken(sam)])).toEqual(['ours-1', 'ours-1', 'ours-1'])
    expect(backend.asked).toEqual(['restore signed-by-auth0'])
    await renewAccountSession(sam)
    expect(backend.asked).toHaveLength(1)
  })

  it('... and however far apart they ask', async () => {
    ended()
    // The answer takes a while, and the screen's other calls keep coming meanwhile
    const answer = globalThis.fetch
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return answer(...args)
    }) as unknown as typeof fetch
    const calls = [0, 5, 10, 15, 25].map(async (wait) => {
      await new Promise((resolve) => setTimeout(resolve, wait))
      return accountToken(sam)
    })
    expect(await Promise.all(calls)).toEqual(Array(5).fill('ours-1'))
    expect(backend.asked).toEqual(['restore signed-by-auth0'])
    expect(auth0.asked).toBe(1)
  })

  it('keeps nothing that comes in after signing out', async () => {
    const answer = globalThis.fetch
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      forgetAccountSession()
      return answer(...args)
    }) as unknown as typeof fetch
    await renewAccountSession(sam)
    expect(session()).toBeNull()
    ended()
    await accountToken(sam)
    expect(session()).toBeNull()
  })

  it('says so when that isn’t good enough, and doesn’t ask again', async () => {
    ended()
    backend.restore = 401
    for (let i = 0; i < 3; i++) await expect(accountToken(sam)).rejects.toMatchObject({ error: 'invalid_grant' })
    expect(backend.asked).toHaveLength(1)
    forgetAccountSession()
    idToken = undefined
    await expect(accountToken(sam)).rejects.toMatchObject({ error: 'invalid_grant' })
    expect(backend.asked).toHaveLength(1)
  })

  it('takes no answer for no answer, and asks again', async () => {
    ended()
    backend.restore = 0
    await expect(accountToken(sam)).rejects.toThrow('Failed to fetch')
    backend.restore = 503
    await expect(accountToken(sam)).rejects.toMatchObject({ status: 503 })
    backend.restore = 200
    expect(await accountToken(sam)).toBe('ours-1')
  })

  it('replaces ours when the backend refuses it', async () => {
    await renewAccountSession(sam)
    ended()
    await accountToken(sam)
    expect(await accountToken(sam, { cacheMode: 'off' })).toBe('ours-2')
    expect(await accountToken(sam)).toBe('ours-2')
    backend.restore = 401
    await expect(accountToken(sam, { cacheMode: 'off' })).rejects.toMatchObject({ error: 'invalid_grant' })
    expect(session()).toBeNull()
  })

  it('goes back to Auth0’s after signing in again, but not to the token it had refused', async () => {
    await renewAccountSession(sam)
    // Good by this device's clock, not by the backend's
    auth0 = { here: 'auth0-token', renews: over(), asked: 0 }
    expect(await accountToken(sam, { cacheMode: 'off' })).toBe('ours-2')
    expect(await accountToken(sam)).toBe('ours-2')
    auth0 = { here: 'a-new-sign-in', renews: 'renewed', asked: 0 }
    expect(await accountToken(sam)).toBe('a-new-sign-in')
    auth0.here = null
    expect(await accountToken(sam)).toBe('renewed')
  })
})

describe('what it isn’t for', () => {
  it('no connection, or an account turned away in Auth0', async () => {
    await renewAccountSession(sam)
    auth0 = { here: null, renews: new TypeError('Failed to fetch'), asked: 0 }
    await expect(accountToken(sam)).rejects.toThrow('Failed to fetch')
    auth0.renews = Object.assign(new Error('user is blocked'), { error: 'invalid_grant' })
    await expect(accountToken(sam)).rejects.toThrow('user is blocked')
    expect(session()).toBeNull()
  })

  it('another account on the same device', async () => {
    await renewAccountSession(sam)
    ended()
    idToken = 'signed-for-kim'
    expect(await accountToken({ ...sam, sub: 'auth0|kim' })).toBe('ours-2')
    expect(backend.asked.at(-1)).toBe('restore signed-for-kim')
    expect(session()?.sub).toBe('auth0|kim')
  })
})
