import { logger } from './logger'

/** How long a refusal is taken as the answer before the database is asked again. */
const SHUT_OFF_MS = 30_000
/** Supabase's answer while a project is shut off (over its quota). */
const SHUT_OFF_STATUS = 402

type Ask = (...args: Parameters<typeof fetch>) => Promise<Response>

/**
 * fetch, for the database's client: while Supabase has the project shut off,
 * its refusal is given at once, and one call every 30 s sees whether it's back.
 *
 * Every Premium call looks up the free period, the "paused" switch and the
 * account, and none of that is remembered when it fails: with the database off
 * (late December 2026 to 2027-01-17) 2,000 simulated viewers were 6,888 calls to
 * it in two minutes, each waited for and refused. Callers see the same error as before.
 */
export function createDatabaseFetch(ask: Ask = (...args) => fetch(...args)): typeof fetch {
  let refusal: { body: string; until: number } | null = null

  const databaseFetch: Ask = async (...args) => {
    const now = Date.now()
    if (refusal && now < refusal.until) {
      return new Response(refusal.body, { status: SHUT_OFF_STATUS, headers: { 'content-type': 'application/json' } })
    }
    // This one finds out; whoever comes meanwhile gets the last answer
    if (refusal) refusal.until = now + SHUT_OFF_MS
    const res = await ask(...args)
    if (res.status === SHUT_OFF_STATUS) {
      const body = await res.text()
      if (!refusal) logger.warn('The database is shut off: asked again every 30 s', { answer: body.slice(0, 200) })
      refusal = { body, until: Date.now() + SHUT_OFF_MS }
      return new Response(body, { status: res.status, headers: { 'content-type': 'application/json' } })
    }
    if (refusal && res.status < 500) {
      logger.warn('The database answers again')
      refusal = null
    }
    return res
  }
  return databaseFetch as typeof fetch
}
