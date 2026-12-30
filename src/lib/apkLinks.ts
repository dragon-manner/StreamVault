/**
 * The short download links typed into Downloader on a TV:
 * stream-vault.site/apk and /tvapk, both the newest release's APK (it's the TV
 * app too; a newer TV-only build is offered by the app itself once installed).
 * vercel.json redirects them, but only as typed exactly. A TV's on-screen
 * keyboard often adds a capital, a trailing slash or a full stop, and those
 * landed on the 404 page. The 404 page sends them on (pages/NotFound.tsx).
 */

const NEWEST_APK = 'https://github.com/dragon-manner/StreamVault/releases/latest/download/StreamVault.apk'

const APK_LINKS: Record<string, string> = {
  apk: NEWEST_APK,
  tvapk: NEWEST_APK,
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
