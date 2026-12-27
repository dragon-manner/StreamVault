/**
 * Staying signed in.
 *
 * Auth0 ends every saved sign-in after a while, however much it's used. The
 * account still showed on the device, but nothing of it worked until its owner
 * signed in again, and nobody should have to. So while the sign-in is good, the
 * device gets a token of StreamVault's own as well (backend lib/accountSession)
 * and renews it whenever it's open; once Auth0 says no, that one goes in its
 * place. A device whose sign-in ended before it had one gets it for the ID
 * token Auth0 left on it.
 */

import { AccessCheckError, fetchAccountSession, restoreAccountSession } from './api'
import { isSignInOver } from './premiumAccess'
import { readStored, writeStored } from './watching'

export interface TokenOptions {
  /** 'off': the last one was refused. 'cache-only': what's on the device, asking nobody. */
  cacheMode?: 'on' | 'off' | 'cache-only'
  [option: string]: unknown
}

/** An account signed in on this device. */
export interface SignedIn {
  /** Its Auth0 id. */
  sub: string
  /** Auth0's token for it, renewed by Auth0 when it has to be. */
  auth0Token: (options?: TokenOptions) => Promise<string | undefined>
  /** Auth0's signed word on who signed in here. */
  idToken: () => Promise<string | undefined>
}

const KEY = 'sv:account-session'
/** It's good for a year from the last time. */
const RENEW_AFTER_MS = 24 * 60 * 60 * 1000

interface Kept {
  sub: string
  token: string
  /** When it was given out. */
  at: number
  /**
   * Set once Auth0 has said no: ours goes in place of its token. Holds the end
   * of the token Auth0 had left here by then ('' if none), so one from a new
   * sign-in is told apart from it.
   */
  over?: string
}

function keptFor(sub: string): Kept | null {
  const kept = readStored<Kept | null>(KEY, null)
  return kept?.sub === sub && kept.token ? kept : null
}

const endOf = (token: string | undefined) => token?.slice(-24) ?? ''
/** Auth0's token as it lies on the device. */
const onDevice = (who: SignedIn, options?: TokenOptions) => who.auth0Token({ ...options, cacheMode: 'cache-only' }).catch(() => undefined)

/** Goes up on signing out: what was on its way by then isn't kept. */
let signOuts = 0
function keep(kept: Kept, since: number): void {
  if (since === signOuts) writeStored(KEY, kept)
}

/** Being restored now, or refused: a "no" holds for as long as the page is open. */
const restoring = new Map<string, Promise<string | null>>()

/** A token of ours for the ID token the device was left with. Null: it isn't good enough. Throws when nobody could say. */
function restore(who: SignedIn, over: string): Promise<string | null> {
  const already = restoring.get(who.sub)
  if (already) return already
  const since = signOuts
  const asked = (async () => {
    const idToken = await who.idToken()
    if (!idToken) return null
    try {
      const token = await restoreAccountSession(idToken)
      keep({ sub: who.sub, token, at: Date.now(), over }, since)
      return token
    } catch (err) {
      if (err instanceof AccessCheckError && [400, 401, 404].includes(err.status)) return null
      throw err
    }
  })()
  restoring.set(who.sub, asked)
  const askAgain = () => void restoring.delete(who.sub)
  asked.then((token) => token && askAgain(), askAgain)
  return asked
}

/** Being asked for now: everything on a screen wants it at the same time, and asking once will do. */
const asking = new Map<string, Promise<string | undefined>>()

/** The account's token for a call to the backend: Auth0's as long as it gives one, then ours. */
export function accountToken(who: SignedIn, options?: TokenOptions): Promise<string | undefined> {
  const what = JSON.stringify([who.sub, options])
  const already = asking.get(what)
  if (already) return already
  const asked = findToken(who, options).finally(() => asking.delete(what))
  asking.set(what, asked)
  return asked
}

async function findToken(who: SignedIn, options?: TokenOptions): Promise<string | undefined> {
  const kept = keptFor(who.sub)
  const lastRefused = options?.cacheMode === 'off'
  if (kept?.over !== undefined && !lastRefused) {
    // Auth0 isn't asked again and again. Someone may have signed in since, though: that's on the device
    const auth0s = await onDevice(who, options)
    if (!auth0s || endOf(auth0s) === kept.over) return kept.token
    const { over: _over, ...good } = kept
    writeStored(KEY, good)
    return auth0s
  }
  try {
    return await who.auth0Token(options)
  } catch (err) {
    if (!isSignInOver(err)) throw err
    // Turned away for good, in Auth0's own dashboard: that's not a sign-in that ran out
    if (/user is blocked/i.test(String((err as Error).message))) {
      forgetAccountSession()
      throw err
    }
    const over = endOf(await onDevice(who, options))
    // Read again: another call may have got it meanwhile
    const given = lastRefused ? null : keptFor(who.sub)
    if (given) writeStored(KEY, { ...given, over } satisfies Kept)
    const token = given?.token ?? (await restore(who, over))
    if (!token) {
      if (lastRefused) forgetAccountSession()
      throw err
    }
    return token
  }
}

/** Get ours while the sign-in is good, and a newer one now and then. If it doesn't work out, the next start asks again. */
export async function renewAccountSession(who: SignedIn): Promise<void> {
  const fresh = () => Date.now() - (keptFor(who.sub)?.at ?? 0) < RENEW_AFTER_MS
  if (fresh()) return
  const since = signOuts
  try {
    const signedInWith = await accountToken(who)
    if (!signedInWith || fresh()) return
    const token = await fetchAccountSession(signedInWith)
    const over = keptFor(who.sub)?.over
    keep({ sub: who.sub, token, at: Date.now(), ...(over === undefined ? {} : { over }) }, since)
  } catch {
    // Offline, or an older backend
  }
}

/** Signed out: nothing of the account stays. */
export function forgetAccountSession(): void {
  signOuts++
  asking.clear()
  restoring.clear()
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Storage blocked: there was nothing in it
  }
}
