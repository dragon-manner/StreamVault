/**
 * The short download links typed into Downloader on a TV:
 * stream-vault.site/apk (the newest APK) and /tvapk (the newest TV build).
 * vercel.json redirects them, but only as typed exactly. A TV's on-screen
 * keyboard often adds a capital, a trailing slash or a full stop, and those
 * landed on the 404 page. The 404 page sends them on (pages/NotFound.tsx).
 */

const MIRROR = 'https://xpickztkltapgelrsdts.supabase.co/storage/v1/object/public/app-releases'

const APK_LINKS: Record<string, string> = {
  apk: `${MIRROR}/StreamVault.apk`,
  tvapk: `${MIRROR}/StreamVault-TV.apk`,
}

/** The download a mistyped short link meant, or null for any other path. */
export function apkLinkFor(pathname: string): string | null {
  const key = pathname
    .toLowerCase()
    .replace(/^\/+/, '')
    .replace(/[^a-z]+$/, '')
    .replace(/[\s-]+/g, '')
  return Object.prototype.hasOwnProperty.call(APK_LINKS, key) ? APK_LINKS[key] : null
}
