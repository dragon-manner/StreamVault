import { useQuery } from '@tanstack/react-query'
import { APP_VERSION, desktop, isAndroid, isTv, isWindows } from './platform'
import { compareVersions, newestRelease, type AppRelease, type GithubRelease } from './releases'

export type { AppRelease } from './releases'

/**
 * Where releases are published (the workflow in .github/workflows/app-release.yml),
 * and the only place the app gets them from. Until 4.0.131 a copy on Supabase
 * Storage was asked first; its downloads used up the free plan's traffic, and
 * Supabase then shut the database off with it (2026-12-30). Never serve
 * installers from there again.
 */
export const GITHUB_REPO = 'dragon-manner/StreamVault'
export const RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases`

/** The file this device installs: the APK on Android, the installer on Windows, the AppImage on Linux. */
function deviceFile(): string | null {
  if (isAndroid) return '.apk'
  if (isWindows) return '.exe'
  return desktop ? '.AppImage' : null
}

export async function fetchLatestRelease(): Promise<AppRelease | null> {
  const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=30`, {
    headers: { Accept: 'application/vnd.github+json' },
  })
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
  return newestRelease((await res.json()) as GithubRelease[], { tv: isTv, file: deviceFile() })
}

/**
 * The newest release on GitHub when it's newer than this build, else null.
 * Asked on launch and every few hours after; GitHub allows 60 unauthenticated
 * calls an hour per address, so this stays far inside it.
 */
export function useAvailableUpdate(): { update: AppRelease | null; latest: AppRelease | null; checking: boolean; refetch: () => void } {
  const { data, isFetching, refetch } = useQuery({
    queryKey: ['app-update'],
    queryFn: fetchLatestRelease,
    staleTime: 3 * 60 * 60 * 1000,
    refetchInterval: 6 * 60 * 60 * 1000,
    retry: 1,
  })
  const latest = data ?? null
  const update = latest && compareVersions(latest.version, APP_VERSION) > 0 ? latest : null
  return { update, latest, checking: isFetching, refetch: () => void refetch() }
}
