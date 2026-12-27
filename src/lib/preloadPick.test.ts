/**
 * The server gets popular films ready on Real-Debrid ahead of time
 * (backend/src/lib/popularPreload). That only helps when the release it holds
 * is the one the app then plays, so its picks are held to the player's here.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { appPlayOrder, PLAYER_SEARCH_LIMIT, preloadCandidates, premiumQueryTitle as serverQueryTitle } from '../../backend/src/lib/preloadPick'
import type { DebridRelease } from './debridApi'
import { premiumQueryTitle, SEARCH_LIMIT } from './premiumSearch'
import { rankReleasesForPlayback } from './releasePlayback'

const GB = 1024 ** 3
const NAMES: [string, number, number, string[]?][] = [
  ['Film.2026.2160p.WEB-DL.DV.H.265-A', 18, 900],
  ['Film.2026.2160p.WEB-DL.DV.HDR10.H.265-B', 20, 800],
  ['Film.2026.1080p.BluRay.REMUX.AVC.TrueHD.Atmos-C', 32, 700],
  ['Film 2026 BDRemux 1080p', 37, 650],
  ['Film.2026.1080p.WEB-DL.DDP5.1.Atmos.H.264-D', 7, 600],
  ['Film (2026) [1080p] [WEBRip] [5.1] [YTS.MX]', 2.4, 1500],
  ['Film.2026.1080p.BluRay.x265.10bit-E', 3, 500],
  ['Film.2026.1080p.WEB.AV1.Opus-F', 2, 400],
  ['Film.2026.IMAX.1080p.WEB-DL.H264-G', 8, 300],
  ['Film.2026.1080p.BluRay.Hi10P.x264-H', 6, 200],
  ['Film.2026.1080p.WEBRip.Dual.Audio.Hindi.English.x264-I', 4, 950, ['multi']],
  ['Film.2026.iTA-ENG.1080p.WEB-DL.H264-J', 5, 930],
  ['Film.2026.FRENCH.1080p.WEB.H264-K', 5, 920],
  ['Фильм / Film (2026) WEB-DL 1080p', 9, 910, ['ru', 'en']],
  ['Film.2026.Hindi.1080p.WEB-DL.AAC.x264-L', 4, 100],
  ['Film.2026.720p.WEB-DL.x264-M', 1.2, 2000],
  ['Film.2026.1080p.HDCAM.x264-N', 3, 3000],
  ['Film.2026.HDTS.x264-O', 2, 2500],
  ['Film.2026.XviD-P.avi', 0.7, 50],
  ['Film.2026.2160p.BluRay.REMUX.HEVC.HDR-Q', 39, 350],
  ['Film.2026.1080p.WEB-DL.x264-R', 0, 90, ['in']],
  ['Film.2026.1080p.WEB-DL.DDP5.1.x265-S', 3, 1100],
  ['Film.2026.1080p.WEB-DL.AAC.x265-T', 3, 80],
  ['Film.2026.1080p.WEB-DL.Dual.Audio.AAC.x265-U', 3, 1050],
]

const releases = NAMES.map(([name, size, seeders, languages], i) => {
  const hash = i.toString(16).padStart(40, '0')
  // Every seventh isn't on Real-Debrid
  return { id: hash, info_hash: hash, name, size: String(Math.round(size * GB)), seeders: String(seeders), leechers: '0', num_files: '1', username: '', added: '0', category: '207', cached: i % 7 !== 3, languages } as DebridRelease
})

/** The list as seen after losing its first pick, again and again: every place in the order gets compared at the top. */
function* shrinking(list: DebridRelease[]): Generator<DebridRelease[]> {
  for (let rest = list; rest.length > 0; rest = rest.slice(1)) yield rest
}

/** Whether the app can hand this device a converted stream with HEVC in it (lib/localStream canFeedConverted). */
let convertsHevc = true
const realMediaSource = globalThis.MediaSource
beforeAll(() => {
  globalThis.MediaSource = { isTypeSupported: (type: string) => convertsHevc || !type.includes('hvc1') } as unknown as typeof MediaSource
})
afterAll(() => {
  globalThis.MediaSource = realMediaSource
})

describe("the server's picks for the preload", () => {
  for (const [hevc, converts] of [[false, false], [true, true], [true, false]]) {
    for (const [audioLang, audioBase] of [['en', 'en'], ['hi', 'en'], ['ja', 'ja']]) {
      for (const runtimeS of [undefined, 7200]) {
        it(`match the app's (HEVC ${hevc}, converted ${converts}, ${audioLang}, running time ${runtimeS ?? 'unknown'})`, () => {
          convertsHevc = converts
          for (const list of shrinking(releases)) {
            const player = rankReleasesForPlayback(list, { hevc, av1: false }, { durationS: runtimeS, appConvertsAudio: true, audioLang, audioBase })
              .filter((r) => r.cached)
              .map((r) => r.name)
            const server = appPlayOrder(list, { hevc, convertsHevc: converts }, { audioLang, audioBase, runtimeS }).map((r) => r.name)
            expect(server).toEqual(player)
          }
        })
      }
    }
  }

  it('leave out what no app plays well', () => {
    const names = preloadCandidates(releases, {}, 99).flat().map((r) => r.name)
    expect(names.filter((n) => /CAM|HDTS|XviD|AV1|Hi10P|\.DV\.H\.265/.test(n))).toEqual([])
    const [avc] = preloadCandidates(releases, {}, 99)
    expect(avc.filter((r) => /265|HEVC|2160p/i.test(r.name))).toEqual([])
  })

  it('search in the same words, among as many releases', () => {
    for (const [title, year] of [['Dune: Part Two', '2024'], ['WALL·E', 2008], ['Stree 2', ''], ['Amélie', '2001']] as const) {
      expect(serverQueryTitle(title, year)).toBe(premiumQueryTitle(title, year))
    }
    expect(PLAYER_SEARCH_LIMIT).toBe(SEARCH_LIMIT)
  })
})
