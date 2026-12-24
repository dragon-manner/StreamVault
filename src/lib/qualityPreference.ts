/**
 * The viewer's preferred quality for Premium — 4K, 1080p, or Auto (the best
 * this connection and device carry, 1080p or better: lib/releasePlayback's
 * hdFloor). Nothing lower is offered as a standing choice; a lower copy of one
 * film can still be picked in the Quality menu. Every player
 * starts a film in it when there's a copy (DebridPlayerPane, the TV's
 * player through it, and the title page's head start, which must pick
 * alike: lib/premiumWarm), and the Quality menu still switches the one
 * playing. Kept on the device: a TV may want 1080p where the laptop wants 4K.
 */

export type QualityPreference = 'auto' | '4K' | '1080p'

export const QUALITY_CHOICES: { value: QualityPreference; label: string; detail: string }[] = [
  { value: 'auto', label: 'Auto', detail: 'The best your connection and device play smoothly — 1080p or better' },
  { value: '4K', label: '4K', detail: 'Ultra HD, when there’s a copy — needs a fast connection' },
  { value: '1080p', label: '1080p', detail: 'Full HD' },
]

/** Resolutions, best first, as parseTorrentQuality labels them. */
const RESOLUTIONS = ['4K', '1080p', '720p', '480p', 'SD'] as const

const STORAGE_KEY = 'sv:player:quality'

export function readQualityPreference(): QualityPreference {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return QUALITY_CHOICES.some((c) => c.value === raw) ? (raw as QualityPreference) : 'auto'
  } catch {
    return 'auto'
  }
}

export function storeQualityPreference(quality: QualityPreference): void {
  try {
    localStorage.setItem(STORAGE_KEY, quality)
  } catch {
    // Not remembering it is fine.
  }
}

export function qualityLabel(quality: QualityPreference): string {
  return QUALITY_CHOICES.find((c) => c.value === quality)?.label ?? 'Auto'
}

/**
 * `releases` with the preferred resolution first, then the nearest ones
 * below it, then those above — each group in the order it came (which is
 * the automatic choice's). Unchanged for Auto. Pure.
 */
export function preferQuality<T>(releases: T[], quality: QualityPreference, resolutionOf: (release: T) => string): T[] {
  if (quality === 'auto') return releases
  const wanted = RESOLUTIONS.indexOf(quality)
  const distance = (release: T): number => {
    const at = RESOLUTIONS.indexOf(resolutionOf(release) as (typeof RESOLUTIONS)[number])
    if (at < 0) return 100
    return at >= wanted ? at - wanted : 10 + (wanted - at)
  }
  return releases
    .map((release, i) => ({ release, i, d: distance(release) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map((x) => x.release)
}
