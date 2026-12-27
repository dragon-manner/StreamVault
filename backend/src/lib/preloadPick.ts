/**
 * Which releases of a film the app would play first — for the server to have
 * them ready before anyone asks (lib/popularPreload).
 *
 * The player chooses on the device (src/lib/releasePlayback
 * rankReleasesForPlayback, src/lib/premiumWarm planPlayback). The device
 * decides one thing the server can't know: what it does with HEVC. So there
 * is one order for each case (DEVICES), all of them the app's, which converts
 * Dolby/DTS audio itself.
 *
 * What only the viewer's device knows is left out: a slow connection, a chosen
 * quality, the release last played. Those plays start as they did before.
 *
 * Mirrors the player's rules; src/lib/preloadPick.test.ts fails when the two
 * stop choosing alike.
 */

import { isImaxRelease, isLikelyNonEnglishRelease } from './releaseNames'
import { releaseLanguageRank } from './releaseLanguage'

export interface PickableRelease {
  name: string
  info_hash: string
  seeders: string
  size: string
  cached?: boolean
  languages?: string[]
}

export interface PickOptions {
  /** The audio language the film plays in, and the one its releases are in when they don't say. */
  audioLang?: string
  audioBase?: string
  /** The film's running time in seconds: tells a file too heavy to stream well. */
  runtimeS?: number
}

/** How many releases the player asks for (src/lib/premiumSearch SEARCH_LIMIT): the choice is made among those. */
export const PLAYER_SEARCH_LIMIT = 25

/** The words the player searches a title by (src/lib/premiumSearch): the cached answer is found by them. */
export function premiumQueryTitle(title: string, year?: string | number): string {
  const clean = title.replace(/[^a-zA-Z0-9\s]/g, ' ').trim()
  return year ? `${clean} ${year}` : clean
}

/** Above this bitrate a file is passed over for a lighter one (the player's HEAVY_FILE_KBPS). */
const HEAVY_FILE_KBPS = 16_000

function quality(name: string): '4K' | '1080p' | '720p' | 'lower' {
  if (/\b(2160p|4K|UHD)\b|\b2160[pi]\d{2}\b/i.test(name)) return '4K'
  if (/\b1080[pi](?:\d{2})?\b/i.test(name)) return '1080p'
  if (/\b720p(?:\d{2})?\b/i.test(name)) return '720p'
  return 'lower'
}

const RESOLUTION_RANK = { '1080p': 0, '4K': 1, '720p': 2, lower: 3 } as const

function codec(name: string): 'avc' | 'hevc' | 'av1' {
  if (/\b([xh][ .]?265|hevc)(?:10)?\b/i.test(name)) return 'hevc'
  if (/\bav1\b/i.test(name)) return 'av1'
  if (/\b([xh][ .]?264|avc)\b/i.test(name)) return 'avc'
  return quality(name) === '4K' ? 'hevc' : 'avc'
}

/** Dolby Vision alone, 10-bit H.264, XviD: pictures no device here shows properly. */
function isUnplayable(name: string): boolean {
  const dolbyVisionOnly = /\b(DV|DoVi|Dolby[ ._-]?Vision)\b/i.test(name) && !/\bHDR/i.test(name)
  return dolbyVisionOnly || isTenBitAvc(name) || /\b(XviD|DivX)\b|\.avi$/i.test(name)
}

function isTenBitAvc(name: string): boolean {
  return codec(name) === 'avc' && /\b(10[ .-]?bits?|Hi10P?)\b/i.test(name)
}

/** Filmed in a cinema, or off a pre-release copy. */
export function isTheatricalRip(name: string): boolean {
  return /\b(HD[ .-]?)?(CAM|TS|TC|TELESYNC|TELECINE)(-?Rip)?\b|\b(DVD|BD)?SCR(EENER)?\b|\bPRE-?DVD(Rip)?\b/i.test(name)
}

const isRemux = (name: string): boolean => /(\b|BD|UHD)REMUX\b/i.test(name)

/** 0: audio every browser plays. 2: Dolby or DTS. 1: the name doesn't say. */
function audioRank(name: string): number {
  if (/\bDTS(-?HD|-?X)?\b|\bTrueHD\b|\bAtmos\b|\bE-?AC-?3\b|\bAC-?3\b|\bDD[P+]?(?:\d(?:\.\d)?)?\b/i.test(name)) return 2
  if (/\b(AAC|Opus|MP3)(\d(\.\d)?)?\b/i.test(name) || /\b(YTS|YIFY)\b/i.test(name)) return 0
  return 1
}

const OTHER_LANGUAGE_RE =
  /\b(ITA|iTALiAN|FRE|FRENCH|TRUEFRENCH|GER|GERMAN|SPA|SPANISH|ESP|LATINO|RUS|UKR|POL|HIN|Hindi|TAM|Tamil|TEL|Telugu|KOR|JAP|JPN)\b/i

function isMultiAudio(name: string): boolean {
  if (/\b(Dual|MULTi)([ ._-]?Audio)?\b/i.test(name)) return true
  return /(\b|\d)(ENG|English)\b/i.test(name) && OTHER_LANGUAGE_RE.test(name.replace(/(\d)x(?=[A-Z])/gi, '$1 '))
}

/** What a device can do with HEVC: show it, and show it with the app converting its audio. */
export interface Device {
  hevc: boolean
  convertsHevc: boolean
}

/**
 * No HEVC (most Linux computers), all of it (Windows, most phones, the TV), and
 * HEVC from a file only, as some Android web views have it: there a Dolby
 * or DTS track counts against an HEVC release again.
 */
const DEVICES: Device[] = [
  { hevc: false, convertsHevc: false },
  { hevc: true, convertsHevc: true },
  { hevc: true, convertsHevc: false },
]

/** The film's releases Real-Debrid has, in the order the app tries them on this device. */
export function appPlayOrder<T extends PickableRelease>(releases: T[], device: Device, { audioLang = 'en', audioBase = 'en', runtimeS }: PickOptions = {}): T[] {
  const key = (r: T): number[] => {
    const size = parseInt(r.size, 10) || 0
    const kbps = runtimeS && size > 0 ? (size * 8) / runtimeS / 1000 : 0
    const video = codec(r.name)
    const converts = video !== 'hevc' || device.convertsHevc
    const audio = converts ? 0 : audioRank(r.name)
    return [
      isUnplayable(r.name) || video === 'av1' || (video === 'hevc' && !device.hevc) ? 1 : 0,
      isTheatricalRip(r.name) ? 1 : 0,
      releaseLanguageRank(r.name, r.languages, audioLang, isLikelyNonEnglishRelease(r.name), audioBase),
      audio === 2 ? 1 : 0,
      RESOLUTION_RANK[quality(r.name)],
      !converts && isMultiAudio(r.name) ? 1 : 0,
      isRemux(r.name) ? 1 : 0,
      kbps > HEAVY_FILE_KBPS ? 1 : 0,
      audio,
      isImaxRelease(r.name) ? 0 : 1,
      -(parseInt(r.seeders, 10) || 0),
      size > 0 ? size : Number.MAX_SAFE_INTEGER,
    ]
  }
  const keys = new Map(releases.map((r) => [r, key(r)]))
  return releases
    .filter((r) => r.cached)
    .sort((a, b) => {
      const ka = keys.get(a) ?? []
      const kb = keys.get(b) ?? []
      const at = ka.findIndex((v, i) => v !== kb[i])
      return at < 0 ? 0 : ka[at] - kb[at]
    })
}

/**
 * The orders worth getting ready: each kind of device's, down to `depth`
 * releases, in case Real-Debrid doesn't have the first after all. A cinema
 * recording is never worth it, nor one the device can't show.
 */
export function preloadCandidates<T extends PickableRelease>(releases: T[], options: PickOptions = {}, depth = 3): T[][] {
  return DEVICES.map((device) =>
    appPlayOrder(releases, device, options)
      .filter((r) => !isTheatricalRip(r.name) && !isUnplayable(r.name) && (device.hevc || codec(r.name) === 'avc') && codec(r.name) !== 'av1')
      .slice(0, depth)
  ).filter((order) => order.length > 0)
}
