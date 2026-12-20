/**
 * The Premium release each title last played from, by IMDb id. The next
 * episode — or the same film another day — starts from it when it can
 * (releasePlayback `continuityRank`): a season pack already in the
 * Real-Debrid account starts at once, and the picture, the audio and the
 * subtitles' timing are what the viewer just had. Failing that, the same
 * group's copy at the same quality.
 */
const KEY = 'sv-last-release'
/** Titles remembered — the oldest go first. */
const MAX_TITLES = 60
/** A season watched months ago: its pack may be long gone from the account, and the viewer's device too. */
const MAX_AGE_MS = 120 * 24 * 60 * 60 * 1000

export interface LastRelease {
  hash: string
  name: string
}

type Stored = Record<string, LastRelease & { at: number }>

function read(): Stored {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Stored) : {}
  } catch {
    return {}
  }
}

export function rememberLastRelease(imdbId: string | null | undefined, release: { info_hash: string; name: string }): void {
  if (!imdbId) return
  const all = read()
  all[imdbId] = { hash: release.info_hash.toUpperCase(), name: release.name, at: Date.now() }
  const kept = Object.entries(all)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_TITLES)
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)))
  } catch {
    /* storage full or private: the next episode is chosen afresh */
  }
}

export function lastReleaseFor(imdbId: string | null | undefined): LastRelease | null {
  if (!imdbId) return null
  const entry = read()[imdbId]
  if (!entry || typeof entry.hash !== 'string' || typeof entry.name !== 'string') return null
  if (Date.now() - entry.at > MAX_AGE_MS) return null
  return { hash: entry.hash, name: entry.name }
}

const TECHNICAL_RE = /^(DL|Rip|DLRip|WEBRip|x26[45]|h26[45]|HEVC|AVC|AV1|AAC\d*|AC3|EAC3|DTS|DDP?\d*|Atmos|\d{3,4}p|10bit|HDR\d*|SDR|DV|WEB|BluRay|REPACK|PROPER|MULTi|DUAL)$/i

/**
 * The group that made a release: "…WEB.h264-EDITH[TGx]" → EDITH, "(1080p
 * BluRay x265 HEVC 10bit AAC 5.1 Silence)" → SILENCE. Null when it can't
 * be told.
 */
export function releaseGroup(name: string): string | null {
  const base = name.replace(/\.(mkv|mp4|avi|m4v)$/i, '').replace(/\s*\[[^\]]*\]\s*$/, '').trim()
  const dashed = base.match(/-([A-Za-z0-9]{2,20})$/)
  // "WEB-DL", "x264-10bit": a format, not who made it
  if (dashed && !TECHNICAL_RE.test(dashed[1])) return dashed[1].toUpperCase()
  if (dashed) return null
  const paren = base.match(/\(([^()]*)\)\s*$/)
  const last = paren?.[1].trim().split(/\s+/).pop()
  return last && /^[A-Za-z][A-Za-z0-9]{1,19}$/.test(last) && !/^(AAC|DDP?|AC3|EAC3|DTS|HEVC|x26[45]|10bit|Atmos|HDR|SDR|WEB|BluRay)$/i.test(last) ? last.toUpperCase() : null
}
