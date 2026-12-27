/**
 * What this viewer may use, worked out from what is known: the account's
 * answer from the backend (GET /me/access), the free period, the admin sign-in.
 *
 * Not getting an answer isn't a "no". The app keeps an account signed in on
 * the device long after its saved sign-in stopped being renewable, and the
 * check then fails every time: members were told "your account doesn't have
 * Premium access" and sent to the other server, while a guest beside them
 * played (2026-12-27). So a sign-in that is over says so and offers to sign in
 * again, a check that didn't get through is asked again, and during the free
 * period neither — nor waiting for the answer — keeps a member out of what a
 * guest has.
 */

import { AccessCheckError, fetchMyAccess, type MyAccess, type PremiumReason } from './api'

/** Why there is no answer: the saved sign-in can't be renewed, or the backend couldn't be asked. */
export type AccessProblem = 'sign-in-over' | 'check-failed'
export type AccessReason = PremiumReason | AccessProblem

export interface AccessAnswer {
  /** The account's access: just asked, or the last answer when this time there was none. */
  access?: MyAccess
  problem?: AccessProblem
}

type GetToken = (options?: { cacheMode?: 'off' }) => Promise<string>

/** Auth0's errors that only signing in again gets past (as opposed to no connection, a timeout, ...). */
const SIGN_IN_OVER = new Set([
  'invalid_grant',
  'missing_refresh_token',
  'login_required',
  'consent_required',
  'interaction_required',
  'account_selection_required',
])

export function isSignInOver(err: unknown): boolean {
  if (err instanceof AccessCheckError) return err.status === 401
  const code = (err as { error?: unknown } | null)?.error
  return typeof code === 'string' && SIGN_IN_OVER.has(code)
}

const RETRIES = 2
const RETRY_AFTER_MS = 1000

/** Asking again at once only makes these worse: too many requests already, or no answer in all the time it had. */
function notNow(err: unknown): boolean {
  return (err instanceof AccessCheckError && err.status === 429) || (err as { name?: unknown } | null)?.name === 'AbortError'
}

/** Ask what the account may use. Never throws: without an answer, it says why. */
export async function askAccess(
  getToken: GetToken,
  { ask = fetchMyAccess, wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) } = {}
): Promise<AccessAnswer> {
  for (let attempt = 0; ; attempt++) {
    try {
      const access = await askOnce(getToken, ask)
      if (!access.unsure) return { access }
    } catch (err) {
      if (isSignInOver(err)) return { problem: 'sign-in-over' }
      if (notNow(err)) return { problem: 'check-failed' }
    }
    if (attempt >= RETRIES) return { problem: 'check-failed' }
    await wait(RETRY_AFTER_MS * 2 ** attempt)
  }
}

async function askOnce(getToken: GetToken, ask: typeof fetchMyAccess): Promise<MyAccess> {
  try {
    return await ask(await getToken())
  } catch (err) {
    if (!(err instanceof AccessCheckError && err.status === 401)) throw err
    // The saved token looked good here but not there (this device's clock is off): get a new one
    return ask(await getToken({ cacheMode: 'off' }))
  }
}

export interface PremiumState {
  /** May play ⚡ Premium. */
  premium: boolean
  reason: AccessReason
  admin: boolean
  /** The admin suspended this account. */
  suspended: boolean
  /**
   * The Premium file may be saved (offline download, Download, open in VLC):
   * the admin always; an account only when it may play Premium and the admin
   * allowed its downloads in the dashboard. Off by default — approved
   * accounts stream only. Magnet-link downloads aren't affected.
   */
  downloads: boolean
  /** Still asking the backend. */
  loading: boolean
  /** Signed in on this device, but only signing in again makes the account work. */
  signInOver: boolean
}

export function premiumState(known: {
  admin: boolean
  signedIn: boolean
  /** The account's answer; undefined while asking for the first time. */
  answer?: AccessAnswer
  /** Premium is free for everyone right now — in the app. */
  promoRunning: boolean
  promoLoading: boolean
  inApp: boolean
}): PremiumState {
  const { admin, signedIn, answer, promoRunning, promoLoading, inApp } = known
  const signInOver = signedIn && !admin && answer?.problem === 'sign-in-over'
  const state = { admin: false, suspended: false, downloads: false, loading: false, signInOver }

  if (admin) return { ...state, premium: true, reason: 'granted', admin: true, downloads: true }
  if (answer?.access && signedIn) {
    const { premium, premiumReason, suspended, debridDownloads } = answer.access
    return { ...state, premium, reason: premiumReason, suspended, downloads: premium && debridDownloads === true }
  }
  // A guest, or an account nothing is known of (yet): free for everyone means them too (streaming only)
  if (promoRunning && inApp) return { ...state, premium: true, reason: 'granted' }
  if (signedIn && !answer) return { ...state, premium: false, reason: 'not-approved', loading: true }
  return { ...state, premium: false, reason: (signedIn && answer?.problem) || 'sign-in-required', loading: promoLoading && inApp }
}
