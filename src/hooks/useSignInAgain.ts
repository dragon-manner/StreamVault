import { useCallback } from 'react'
import { useAuth0 } from '@auth0/auth0-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { isRunningInApp } from '@/lib/premiumPromo'

/**
 * Sign in again, for an account whose saved sign-in is over (see
 * lib/premiumAccess) — it still counts as signed in, so /login would send it
 * straight back. The app signs in through another browser, its own way: its
 * Premium screen has the button.
 */
export function useSignInAgain(): () => void {
  const { loginWithRedirect } = useAuth0()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  return useCallback(() => {
    if (isRunningInApp()) navigate('/premium')
    else void loginWithRedirect({ appState: { returnTo: pathname + search } })
  }, [loginWithRedirect, navigate, pathname, search])
}
