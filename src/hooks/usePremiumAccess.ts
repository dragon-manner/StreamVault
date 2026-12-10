import { useQuery } from '@tanstack/react-query'
import { useAuth0 } from '@auth0/auth0-react'
import { fetchMyAccess, type PremiumReason } from '@/lib/api'
import { useIsAdmin } from './useIsAdmin'
import { isRunningInApp, usePremiumPromo } from '@/lib/premiumPromo'

export interface PremiumAccessState {
  /** May play ⚡ Premium. */
  premium: boolean
  reason: PremiumReason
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
  /**
   * When Premium is free for everyone (the admin's free period), the time it
   * ends — whether or not this viewer would have Premium anyway. Null otherwise.
   */
  freeUntil: string | null
}

export const MY_ACCESS_QUERY_KEY = 'me-access'

/**
 * Whether this viewer may use ⚡ Premium: the admin always, a signed-in
 * account when the admin approved it (asked of the backend), a guest only
 * while the admin has made Premium free for everyone — in the app.
 * A UI hint only — the backend checks every Premium call itself.
 */
export function usePremiumAccess(): PremiumAccessState {
  const admin = useIsAdmin()
  const { isAuthenticated, getAccessTokenSilently, user } = useAuth0()
  const { promo, running: promoRunning, loading: promoLoading } = usePremiumPromo()
  const freeUntil = promoRunning ? (promo?.endsAt ?? null) : null
  const { data, isLoading } = useQuery({
    queryKey: [MY_ACCESS_QUERY_KEY, user?.sub, promoRunning],
    queryFn: async () => fetchMyAccess(await getAccessTokenSilently()),
    enabled: isAuthenticated && !admin,
    staleTime: 60_000,
    retry: 1,
  })

  if (admin) return { premium: true, reason: 'granted', admin: true, suspended: false, downloads: true, loading: false, freeUntil }
  if (!isAuthenticated) {
    // Free for everyone: a guest in the app plays too (streaming only)
    if (promoRunning && isRunningInApp()) {
      return { premium: true, reason: 'granted', admin: false, suspended: false, downloads: false, loading: false, freeUntil }
    }
    return {
      premium: false,
      reason: 'sign-in-required',
      admin: false,
      suspended: false,
      downloads: false,
      loading: promoLoading && isRunningInApp(),
      freeUntil,
    }
  }
  if (!data) {
    return { premium: false, reason: 'not-approved', admin: false, suspended: false, downloads: false, loading: isLoading, freeUntil }
  }
  return {
    premium: data.premium,
    reason: data.premiumReason,
    admin: false,
    suspended: data.suspended,
    downloads: data.premium && data.debridDownloads === true,
    loading: false,
    freeUntil,
  }
}
