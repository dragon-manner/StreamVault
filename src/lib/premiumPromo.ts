import { useQuery } from '@tanstack/react-query'

/**
 * "Premium free for everyone": while the admin has it on, anyone in the
 * StreamVault app plays ⚡ Premium — no sign-in, no approval — until
 * `endsAt`. The backend decides (backend/src/lib/premiumPromo.ts); this is
 * what the UI shows and unlocks with: Premium for guests in the app, the
 * app's one-time notice, and on the website a word that it's free in the app.
 */

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000'

export interface PremiumPromo {
  active: boolean
  /** When this free period began — the app's notice is shown once per period. */
  startedAt: string | null
  endsAt: string | null
}

export const PREMIUM_PROMO_QUERY_KEY = 'premium-promo'

const NONE: PremiumPromo = { active: false, startedAt: null, endsAt: null }

export async function fetchPremiumPromo(): Promise<PremiumPromo> {
  const res = await fetch(`${API_BASE}/premium/promo`)
  // An older backend (404) or a failure: no promo
  if (!res.ok) return NONE
  const data = (await res.json()) as Partial<PremiumPromo>
  return { active: data.active === true, startedAt: data.startedAt ?? null, endsAt: data.endsAt ?? null }
}

/** Is it still running at `now` — the answer may be minutes old, and the period ends on the second. */
export function promoRunning(promo: PremiumPromo | undefined, now: number = Date.now()): boolean {
  return !!promo?.active && !!promo.endsAt && now < Date.parse(promo.endsAt)
}

/** Whole days left, counting a part day as one: 10 on the first day of a 10-day period, 1 on its last. */
export function promoDaysLeft(endsAt: string, now: number = Date.now()): number {
  return Math.max(0, Math.ceil((Date.parse(endsAt) - now) / 86_400_000))
}

/**
 * "Sunday, 20 December" — the last day it's free, in the viewer's own words.
 * A period started late at night ends in the small hours (10 days from
 * 00:40 is 00:40); naming that day would read as if all of it were free, so
 * an end before 6 am names the day before.
 */
export function promoEndDay(endsAt: string, locale?: string): string {
  const end = new Date(endsAt)
  if (end.getHours() < 6) end.setDate(end.getDate() - 1)
  return end.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })
}

/** "10 days" / "1 day". */
export function daysWord(days: number): string {
  return `${days} ${days === 1 ? 'day' : 'days'}`
}

/**
 * The free period, asked once a minute at most. `running` is false while
 * still asking, after it ends, and if the backend can't be reached.
 */
export function usePremiumPromo(enabled = true): { promo: PremiumPromo | undefined; running: boolean; loading: boolean } {
  const { data, isLoading } = useQuery({
    queryKey: [PREMIUM_PROMO_QUERY_KEY],
    queryFn: fetchPremiumPromo,
    enabled,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  })
  return { promo: data, running: promoRunning(data), loading: enabled && isLoading }
}

// ---------------------------------------------------------------------------
// Running in the app?
// ---------------------------------------------------------------------------

let inApp = false

/** The StreamVault app says so at start (app/src/main.tsx); the website never does. */
export function markRunningInApp(): void {
  inApp = true
}

/** The free period is the app's: the website still shows Premium as invite-only. */
export function isRunningInApp(): boolean {
  return inApp
}
