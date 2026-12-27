import { useCallback, useEffect, useMemo, type ReactNode } from 'react'
import { Auth0Context, useAuth0, type Auth0ContextInterface } from '@auth0/auth0-react'
import { accountToken, forgetAccountSession, renewAccountSession, type SignedIn, type TokenOptions } from '@/lib/accountSession'
import { isSignInOver } from '@/lib/premiumAccess'

/**
 * Goes right inside Auth0's provider, on the site and in the app: everything
 * below asks useAuth0() for the account's token as before, and gets one that
 * works when Auth0 has ended the sign-in too (lib/accountSession).
 *
 * `signOutWhenOver`: an account that really can't be kept shows as signed out.
 * The site does that; the app goes on showing it, with what the device has of it.
 */
export function KeepSignedIn({ children, signOutWhenOver = false }: { children: ReactNode; signOutWhenOver?: boolean }) {
  const auth0 = useAuth0()
  const { isAuthenticated, user, getAccessTokenSilently: askAuth0, getIdTokenClaims, logout: leaveAuth0 } = auth0
  const sub = isAuthenticated ? user?.sub : undefined

  const who = useMemo<SignedIn | null>(
    () => (sub ? { sub, auth0Token: (options) => askAuth0(options), idToken: async () => (await getIdTokenClaims())?.__raw } : null),
    [sub, askAuth0, getIdTokenClaims]
  )

  const logout = useCallback<Auth0ContextInterface['logout']>(
    (options) => {
      forgetAccountSession()
      return leaveAuth0(options)
    },
    [leaveAuth0]
  )

  const getToken = useCallback(
    async (options?: TokenOptions) => {
      if (!who) return askAuth0(options)
      try {
        return await accountToken(who, options)
      } catch (err) {
        if (signOutWhenOver && isSignInOver(err)) void logout({ openUrl: false })
        throw err
      }
    },
    [who, askAuth0, logout, signOutWhenOver]
  )

  useEffect(() => {
    if (who) void renewAccountSession(who)
  }, [who])

  const value = useMemo(() => ({ ...auth0, logout, getAccessTokenSilently: getToken as Auth0ContextInterface['getAccessTokenSilently'] }), [auth0, logout, getToken])
  return <Auth0Context.Provider value={value}>{children}</Auth0Context.Provider>
}
