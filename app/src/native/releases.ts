/** App releases are tagged app-v1.2.3 so they never mix with anything else in the repo. */
const TAG_PREFIX = 'app-v'
/** TV-only builds (the workflow's "tv_only" run): pre-releases that only a TV is offered. */
const TV_TAG_PREFIX = 'tv-v'

export interface AppRelease {
  version: string
  notes: string
  publishedAt: string
  pageUrl: string
  /** The download for this device: the APK on Android, the AppImage on Linux, the installer on Windows. */
  assetUrl: string | null
  assetSize: number | null
  /** SHA-256 of the file, when GitHub has hashed it. */
  assetSha256?: string
}

export interface GithubRelease {
  tag_name: string
  body: string | null
  draft: boolean
  prerelease: boolean
  published_at: string
  html_url: string
  /** `digest` is "sha256:<hex>" on every asset GitHub has hashed. */
  assets: { name: string; browser_download_url: string; size: number; digest?: string | null }[]
}

/** Compare dotted versions numerically: 1.0.10 is newer than 1.0.9. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** The version a release is for this device, or null when it isn't one for it. */
function versionFor(release: GithubRelease, tv: boolean): string | null {
  if (release.draft) return null
  if (!release.prerelease && release.tag_name.startsWith(TAG_PREFIX)) return release.tag_name.slice(TAG_PREFIX.length)
  if (tv && release.tag_name.startsWith(TV_TAG_PREFIX)) return release.tag_name.slice(TV_TAG_PREFIX.length)
  return null
}

/**
 * The newest release for this device. `file` is the ending of what it installs
 * (null: nothing, the release's page is opened). A TV takes a full release or
 * a TV-only one, whichever is newer; phones and computers never see the latter.
 */
export function newestRelease(releases: GithubRelease[], device: { tv: boolean; file: string | null }): AppRelease | null {
  const newest = releases
    .flatMap((release) => {
      const version = versionFor(release, device.tv)
      return version ? [{ release, version }] : []
    })
    .sort((a, b) => compareVersions(b.version, a.version))[0]
  if (!newest) return null
  const { release, version } = newest
  const { file } = device
  const asset = file ? release.assets.find((a) => a.name.endsWith(file)) : undefined
  return {
    version,
    notes: release.body ?? '',
    publishedAt: release.published_at,
    pageUrl: release.html_url,
    assetUrl: asset?.browser_download_url ?? null,
    assetSize: asset?.size ?? null,
    assetSha256: asset?.digest?.startsWith('sha256:') ? asset.digest.slice('sha256:'.length) : undefined,
  }
}
