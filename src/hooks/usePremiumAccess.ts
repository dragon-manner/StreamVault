import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth0 } from '@auth0/auth0-react'
import { useIsAdmin } from './useIsAdmin'
import { isRunningInApp, usePremiumPromo } from '@/lib/premiumPromo'
import { askAccess, premiumState, type AccessAnswer, type PremiumState } from '@/lib/premiumAccess'

export interface PremiumAccessState extends PremiumState {
  /**
   * When Premium is free for everyone (the admin's free period), the time it
   * ends — whether or not this viewer would have Premium anyway. Null otherwise.
   */
  freeUntil: string | null
  /** Ask again now, after a check that failed. */
  retry: () => void
}

export const MY_ACCESS_QUERY_KEY = 'me-access'

/** A check that failed is made again this often, until it gets through. */
const ASK_AGAIN_MS = 20_000

/**
 * Whether this viewer may use ⚡ Premium: the admin always, a signed-in
 * account when the admin approved it (asked of the backend), a guest only
 * while the admin has made Premium free for everyone — in the app.
 * A UI hint only — the backend checks every Premium call itself.
 */
export function usePremiumAccess(): PremiumAccessState {
  const admin = useIsAdmin()
  const queryClient = useQueryClient()
  const { isAuthenticated, getAccessTokenSilently, user } = useAuth0()
  const { promo, running: promoRunning, loading: promoLoading } = usePremiumPromo()
  const queryKey = [MY_ACCESS_QUERY_KEY, user?.sub, promoRunning]
  const { data, refetch } = useQuery({
    queryKey,
    queryFn: async (): Promise<AccessAnswer> => {
      const answer = await askAccess((options) => getAccessTokenSilently(options))
      if (answer.access) return answer
      // No answer this time: what was known stands, so a film isn't stopped by it — unless the backend just refused it
      const before = queryClient.getQueryState<AccessAnswer>(queryKey)
      return before?.isInvalidated ? answer : { ...answer, access: before?.data?.access }
    },
    enabled: isAuthenticated && !admin,
    staleTime: (query) => (query.state.data?.problem ? 0 : 60_000),
    refetchInterval: (query) => (query.state.data?.problem === 'check-failed' ? ASK_AGAIN_MS : false),
    retry: false,
    // Without a connection it answers "check-failed" rather than wait, still asking, for one
    networkMode: 'always',
  })

  return {
    ...premiumState({ admin, signedIn: isAuthenticated, answer: data, promoRunning, promoLoading, inApp: isRunningInApp() }),
    freeUntil: promoRunning ? (promo?.endsAt ?? null) : null,
    retry: () => void refetch(),
  }
}
