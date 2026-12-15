import { APP_VERSION, isWebos } from './platform'

/**
 * Signed-in calls this app makes to the StreamVault backend say they come
 * from the app (`X-StreamVault-Client: app/<version>`; the webOS TV build,
 * which shares this entry point, sends `webos/<version>`). The website and the
 * app both run as https://stream-vault.site, so this is how the backend tells
 * them apart — an approved account's Premium plays in the app only (see
 * backend/src/lib/clientKind.ts). Calls to anywhere else are left alone.
 *
 * Only calls that already carry an Authorization header are marked, and a
 * guest's Premium calls (`/debrid/…`, which play while the admin has made
 * Premium free for everyone): every other check of the header sits behind a
 * sign-in, and those calls make a CORS preflight anyway. Adding a custom
 * header to the other anonymous ones (search, title details, browse rows)
 * would cost each a preflight of its own — a second round trip that Chromium
 * can't cache across URLs, which doubled every search and title load.
 */
export const CLIENT_HEADER = 'X-StreamVault-Client'

export function markAppRequests(apiBase: string = import.meta.env.VITE_API_URL, onWebos: () => boolean = () => isWebos): void {
  if (!apiBase || typeof window === 'undefined') return
  const original = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!url.startsWith(apiBase)) return original(input, init)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    if (!headers.has('Authorization') && !isPremiumCall(url, apiBase)) return original(input, init)
    // The LG webOS TV build runs this same entry point but is not one of the apps an approved account's Premium is kept to
    // (backend/src/lib/clientKind.ts): it says what it is, so the backend can tell, and decide, for itself
    headers.set(CLIENT_HEADER, `${onWebos() ? 'webos' : 'app'}/${APP_VERSION}`)
    return original(input, { ...init, headers })
  }
}

/** A call to the Premium server (`<api>/debrid/…`). */
export function isPremiumCall(url: string, apiBase: string): boolean {
  return url.startsWith(`${apiBase.replace(/\/+$/, '')}/debrid/`)
}
