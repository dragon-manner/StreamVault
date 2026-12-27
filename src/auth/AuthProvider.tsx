import { Auth0Provider } from '@auth0/auth0-react'
import { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { KeepSignedIn } from './KeepSignedIn'

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()

  const domain = import.meta.env.VITE_AUTH0_DOMAIN
  const clientId = import.meta.env.VITE_AUTH0_CLIENT_ID
  const audience = import.meta.env.VITE_AUTH0_AUDIENCE

  if (!domain || !clientId || !audience) {
    return (
      <div className="p-4 text-red-500">
        Missing Auth0 environment variables
      </div>
    )
  }

  return (
    <Auth0Provider
      domain={domain}
      clientId={clientId}
      authorizationParams={{
        redirect_uri: window.location.origin,
        audience,
        scope: 'openid profile email offline_access',
      }}
      cacheLocation="localstorage"
      useRefreshTokens
      // A refresh token that Auth0 has ended, rotated away or lost: KeepSignedIn goes
      // on with StreamVault's own token. Auth0's library would try a hidden frame
      // instead, which needs a third-party cookie, and sign the account out without it.
      useRefreshTokensFallback={false}
      onRedirectCallback={(appState) => {
        navigate(appState?.returnTo || '/', { replace: true })
      }}
    >
      <KeepSignedIn signOutWhenOver>{children}</KeepSignedIn>
    </Auth0Provider>
  )
}
