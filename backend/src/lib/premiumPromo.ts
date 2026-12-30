/**
 * "Premium free for everyone": for as many days as the admin picks, anyone
 * in the StreamVault app plays ⚡ Premium — no sign-in, no approval. Started,
 * changed and stopped from the admin dashboard (PUT
 * /admin/settings/premium-promo); read by the Premium gate
 * (middleware/premiumAccess), /me/access and the public GET /premium/promo
 * the app asks to show its "free for N days" notice.
 *
 * Kept as one site setting — AppSetting 'premium-promo' →
 * { startedAt, endsAt } — so it needs no migration. It ends by itself when
 * `endsAt` passes: accounts the admin approved keep Premium as before,
 * everyone else is back to the invite-only rules. Stopping it early sets
 * `endsAt` to now. "Premium paused for everyone" outranks it.
 *
 * The app's notice is shown once per period: `startedAt` is its id, so
 * changing the number of days of a running period doesn't show it again.
 */

import { supabaseAdmin } from './supabase'
import { logger } from './logger'

export const PROMO_KEY = 'premium-promo'
export const PROMO_MAX_DAYS = 90
const DAY_MS = 24 * 60 * 60 * 1000
const TTL_MS = 30_000

export interface PremiumPromo {
  /** Premium is free for everyone in the app right now. */
  active: boolean
  /** When the current (or last) free period began — ISO time, or null if there never was one. */
  startedAt: string | null
  /** When it ends (or ended) — ISO time, or null. */
  endsAt: string | null
}

type DbError = { code?: string; message?: string }

const NONE: PremiumPromo = { active: false, startedAt: null, endsAt: null }

const isIsoTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))

/** The promo a stored setting describes, as of `now`. Anything unreadable is "no promo". */
export function promoFromSetting(value: unknown, now: number = Date.now()): PremiumPromo {
  const v = value as { startedAt?: unknown; endsAt?: unknown } | null | undefined
  if (!v || !isIsoTime(v.startedAt) || !isIsoTime(v.endsAt)) return NONE
  return { active: Date.parse(v.startedAt) <= now && now < Date.parse(v.endsAt), startedAt: v.startedAt, endsAt: v.endsAt }
}

/** A whole number of days from 1 to PROMO_MAX_DAYS, or null. */
export function promoDays(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= PROMO_MAX_DAYS ? raw : null
}

/**
 * The setting after the admin asks for `days` days from now: a running
 * period keeps its start (so the app's notice isn't shown again), a new one
 * starts now.
 */
export function startedPromoSetting(current: PremiumPromo, days: number, now: number = Date.now()): { startedAt: string; endsAt: string } {
  const startedAt = current.active && current.startedAt ? current.startedAt : new Date(now).toISOString()
  return { startedAt, endsAt: new Date(now + days * DAY_MS).toISOString() }
}

/**
 * The period the admin started on 2026-12-10, for a server that starts while
 * the database doesn't answer: Supabase shut it off from late December 2026
 * until its quota refills on 2027-01-17, and any restart until then would
 * have ended the free period for everyone. Used only while the setting has
 * never been read; the first read that works outranks it, "stopped" included.
 */
const LAST_KNOWN = { startedAt: '2026-12-10T19:01:37.310Z', endsAt: '2027-03-29T10:41:27.720Z' }

let cached: { at: number; value: unknown } | null = null

async function readSetting(): Promise<{ value: unknown; error: DbError | null }> {
  try {
    const { data, error } = await supabaseAdmin.from('AppSetting').select('value').eq('key', PROMO_KEY).maybeSingle()
    return { value: (data as { value?: unknown } | null)?.value ?? null, error }
  } catch (err: unknown) {
    return { value: null, error: { message: err instanceof Error ? err.message : String(err) } }
  }
}

/**
 * The free period as it stands. Read on every Premium call, so the stored
 * setting is cached for 30 s; whether it is still running is worked out from
 * `endsAt` each time, so it ends on the second. Never read yet and unreadable: LAST_KNOWN.
 */
export async function getPremiumPromo(): Promise<PremiumPromo> {
  if (cached && Date.now() - cached.at < TTL_MS) return promoFromSetting(cached.value)
  const { value, error } = await readSetting()
  if (error) {
    logger.warnSometimes('Premium promo lookup failed', { error: error.message })
    // What was read last still stands (its end is checked against the clock)
    return promoFromSetting(cached ? cached.value : LAST_KNOWN)
  }
  cached = { at: Date.now(), value }
  return promoFromSetting(value)
}

async function save(value: { startedAt: string; endsAt: string }): Promise<{ promo: PremiumPromo; error: DbError | null }> {
  const { error } = await supabaseAdmin.from('AppSetting').upsert({ key: PROMO_KEY, value, updatedAt: new Date().toISOString() })
  if (error) return { promo: NONE, error }
  cached = { at: Date.now(), value }
  return { promo: promoFromSetting(value), error: null }
}

/** Make Premium free for everyone for `days` days from now (or change a running period to end then). */
export async function startPremiumPromo(days: number): Promise<{ promo: PremiumPromo; error: DbError | null }> {
  // Read fresh, not from the cache: a running period keeps its start.
  const current = await readSetting()
  if (current.error) return { promo: NONE, error: current.error }
  return save(startedPromoSetting(promoFromSetting(current.value), days))
}

/** End the free period now. Approved accounts keep Premium; everyone else loses it. */
export async function stopPremiumPromo(): Promise<{ promo: PremiumPromo; error: DbError | null }> {
  const current = await readSetting()
  if (current.error) return { promo: NONE, error: current.error }
  const promo = promoFromSetting(current.value)
  if (!promo.active || !promo.startedAt) return { promo, error: null }
  return save({ startedAt: promo.startedAt, endsAt: new Date().toISOString() })
}

export const __test = {
  reset: () => {
    cached = null
  },
}
