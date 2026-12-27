import { describe, expect, it } from 'bun:test'
import { AccessCheckError, type MyAccess } from './api'
import { askAccess, isSignInOver, premiumState } from './premiumAccess'

const GRANTED: MyAccess = { premium: true, premiumReason: 'granted', suspended: false, debridDownloads: false }
const wait = async () => {}
const token = async () => 'token'
/** What Auth0's library rejects with. */
const auth0Error = (error: string) => Object.assign(new Error(error), { error })

describe('asking what an account may use', () => {
  it('answers with the account’s access', async () => {
    expect(await askAccess(token, { ask: async () => GRANTED, wait })).toEqual({ access: GRANTED })
  })

  it('says the sign-in is over, at once, when it can’t be renewed', async () => {
    for (const code of ['invalid_grant', 'missing_refresh_token', 'login_required']) {
      let asked = 0
      const getToken = async () => {
        asked++
        throw auth0Error(code)
      }
      expect(await askAccess(getToken, { ask: async () => GRANTED, wait })).toEqual({ problem: 'sign-in-over' })
      expect(asked).toBe(1)
    }
  })

  it('tries again when it didn’t get through, and only then gives up', async () => {
    let asked = 0
    const flaky = async () => {
      if (++asked < 3) throw asked === 1 ? new TypeError('Failed to fetch') : new AccessCheckError(503)
      return GRANTED
    }
    expect(await askAccess(token, { ask: flaky, wait })).toEqual({ access: GRANTED })
    expect(asked).toBe(3)
    const down = async () => Promise.reject(new AccessCheckError(503))
    expect(await askAccess(token, { ask: down, wait })).toEqual({ problem: 'check-failed' })
    expect(await askAccess(async () => Promise.reject(auth0Error('timeout')), { ask: down, wait })).toEqual({ problem: 'check-failed' })
  })

  it('leaves it for later when asking again at once would only make it worse', async () => {
    for (const err of [new AccessCheckError(429), new DOMException('The operation was aborted.', 'AbortError')]) {
      let asked = 0
      const ask = async () => {
        asked++
        throw err
      }
      expect(await askAccess(token, { ask, wait })).toEqual({ problem: 'check-failed' })
      expect(asked).toBe(1)
    }
  })

  it('doesn’t take the backend’s guess for an answer', async () => {
    const guess: MyAccess = { premium: false, premiumReason: 'not-approved', suspended: false, unsure: true }
    let asked = 0
    expect(await askAccess(token, { ask: async () => (++asked < 2 ? guess : GRANTED), wait })).toEqual({ access: GRANTED })
    expect(await askAccess(token, { ask: async () => guess, wait })).toEqual({ problem: 'check-failed' })
  })

  it('gets a new token when the backend refuses the saved one', async () => {
    const getToken = async (options?: { cacheMode?: 'off' }) => (options?.cacheMode === 'off' ? 'new' : 'saved')
    const ask = async (t: string) => (t === 'new' ? GRANTED : Promise.reject(new AccessCheckError(401)))
    expect(await askAccess(getToken, { ask, wait })).toEqual({ access: GRANTED })
    expect(await askAccess(getToken, { ask: async () => Promise.reject(new AccessCheckError(401)), wait })).toEqual({ problem: 'sign-in-over' })
  })

  it('takes nothing else for a sign-in that is over', () => {
    for (const err of [new AccessCheckError(500), new TypeError('x'), auth0Error('timeout'), null, 'invalid_grant']) expect(isSignInOver(err)).toBe(false)
  })
})

describe('what a viewer may use', () => {
  const app = { admin: false, signedIn: true, promoRunning: false, promoLoading: false, inApp: true }

  it('is what the account’s answer says', () => {
    expect(premiumState({ ...app, answer: { access: GRANTED } })).toMatchObject({ premium: true, reason: 'granted', downloads: false, loading: false })
    expect(premiumState({ ...app, answer: { access: { ...GRANTED, premium: false, premiumReason: 'not-approved' } } })).toMatchObject({ premium: false, reason: 'not-approved' })
    expect(premiumState(app)).toMatchObject({ premium: false, loading: true })
  })

  it('is never "not approved" for want of an answer', () => {
    expect(premiumState({ ...app, answer: { problem: 'sign-in-over' } })).toMatchObject({ premium: false, reason: 'sign-in-over', signInOver: true, loading: false })
    expect(premiumState({ ...app, answer: { problem: 'check-failed' } })).toMatchObject({ premium: false, reason: 'check-failed', signInOver: false })
  })

  it('is at least what a guest has while Premium is free for everyone', () => {
    const free = { ...app, promoRunning: true }
    for (const problem of ['sign-in-over', 'check-failed'] as const) {
      expect(premiumState({ ...free, answer: { problem } })).toMatchObject({ premium: true, reason: 'granted', downloads: false })
      // In the app only
      expect(premiumState({ ...free, inApp: false, answer: { problem } })).toMatchObject({ premium: false, reason: problem })
    }
    expect(premiumState({ ...free, signedIn: false })).toMatchObject({ premium: true })
    // Still waiting for the account's answer: no need to
    expect(premiumState(free)).toMatchObject({ premium: true, loading: false, downloads: false })
    // The admin paused this account: known, so it stays out
    expect(premiumState({ ...free, answer: { access: { ...GRANTED, premium: false, premiumReason: 'paused' } } })).toMatchObject({ premium: false, reason: 'paused' })
  })

  it('stays what it was when a later check fails, so nothing stops mid-film', () => {
    expect(premiumState({ ...app, answer: { access: GRANTED, problem: 'check-failed' } })).toMatchObject({ premium: true })
    expect(premiumState({ ...app, answer: { access: GRANTED, problem: 'sign-in-over' } })).toMatchObject({ premium: true, signInOver: true })
  })

  it('is everything for the admin, and invite-only for a guest otherwise', () => {
    expect(premiumState({ ...app, admin: true, answer: { problem: 'sign-in-over' } })).toMatchObject({ premium: true, admin: true, downloads: true, signInOver: false })
    expect(premiumState({ ...app, signedIn: false })).toMatchObject({ premium: false, reason: 'sign-in-required' })
    expect(premiumState({ ...app, signedIn: false, promoLoading: true })).toMatchObject({ loading: true })
  })
})
