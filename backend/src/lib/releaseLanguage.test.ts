import { describe, it, expect } from 'bun:test'
import { releaseLanguageRank, releaseLanguages, torrentioLanguages } from './releaseLanguage'
import { isExtrasRelease, isLightAvc, selectBalancedReleases, type DebridRelease } from './debrid'

const row = (name: string, languages?: string[]): DebridRelease => ({
  id: name,
  name,
  info_hash: name,
  seeders: '5',
  leechers: '0',
  size: '1000',
  num_files: '1',
  username: 'torrentio',
  added: '0',
  category: '208',
  cached: true,
  ...(languages ? { languages } : {}),
})

describe("Torrentio's language tags", () => {
  it('reads the last line of a result', () => {
    expect(torrentioLanguages('The Family Man S01 1080p\nFamily Man S01E01.mkv\n👤 3 💾 1.31 GB ⚙️ ThePirateBay\nMulti Subs / 🇮🇳')).toEqual(['in'])
    expect(torrentioLanguages('Name\n👤 1 💾 495 MB ⚙️ 1337x\nDual Audio / 🇬🇧 / 🇮🇳')).toEqual(['multi', 'en', 'in'])
    // No tag line
    expect(torrentioLanguages('The.Family.Man.2019.S03E01.1080p.WEB.h264-EDITH\n👤 2 💾 4.29 GB ⚙️ ThePirateBay')).toEqual([])
  })
})

describe('the release search for a language', () => {
  it('keeps Hindi releases of a Hindi original within the limit, first', () => {
    const rows = [
      row('The.Family.Man.2019.S03E01.1080p.WEB.h264-EDITH'),
      row('The Family Man 2019 S03E01 1080p AMZN WEB-DL DD 5 1 H 264-playWEB'),
      row('The Family Man S03 (2025) Hindi 1080p WEBRip x265 DDP 5.1 ESub', ['in']),
    ]
    expect(selectBalancedReleases(rows, 2, 'hi').map((r) => r.name)).toEqual([rows[2].name, rows[0].name])
    // English, as before: the unlabelled ones
    expect(selectBalancedReleases(rows, 2).map((r) => r.name)).not.toContain(rows[2].name)
  })

  it('ranks names it can read', () => {
    expect(releaseLanguages('[Hin.Tam.Tel.Eng] ESub', ['en', 'in'])).toEqual(new Set(['en', 'hi', 'ta', 'te']))
    expect(releaseLanguageRank('Jawan 2023 Hindi 1080p', [], 'hi', true)).toBe(0)
    expect(releaseLanguageRank('Jawan 2023 1080p', ['in'], 'hi', false)).toBe(1)
    expect(releaseLanguageRank('Jawan 2023 1080p', [], 'hi', false)).toBe(2)
    expect(releaseLanguageRank('Jawan 2023 [Tamil] 1080p', ['in'], 'hi', true)).toBe(3)
    expect(releaseLanguageRank('Jawan 2023 Hindi 1080p', [], 'en', true)).toBe(1)
  })
})

describe('anime', () => {
  it('reads "Dubbed" and keeps Japanese releases first for anime', () => {
    expect(torrentioLanguages('Name\n👤 1 💾 1 GB ⚙️ 1337x\nDubbed / Dual Audio / 🇬🇧')).toEqual(['dub', 'multi', 'en'])
    const rows = [
      row('[Bl4ckDevil] Your Name 1080p [English Dub]', ['dub', 'en']),
      row('[SubsPlease] Sousou no Frieren - 01 (1080p)'),
      row('[Judas] Sousou no Frieren 1080p [Dual-Audio]', ['dub', 'multi', 'en']),
    ]
    expect(selectBalancedReleases(rows, 2, 'ja', 'ja').map((r) => r.name)).not.toContain(rows[0].name)
    expect(selectBalancedReleases(rows, 1, 'en', 'ja')[0].name).toBe(rows[0].name)
    expect(releaseLanguageRank('[Erai-raws] Frieren [ENG][POR-BR]', ['en', 'pt'], 'ja', false, 'ja')).toBe(0)
  })
})

describe('TV releases: what Play should never pick', () => {
  it('puts a release named for another audience after the English ones, though it has English too', () => {
    const russian = 'Во все тяжкие / Breaking Bad [S01-05] (2008-2013) BDRip 1080p | P P2 A | LostFilm'
    expect(releaseLanguageRank(russian, ['ru', 'en'], 'en', false)).toBe(1)
    expect(releaseLanguageRank('Breaking.Bad.S03.1080p.BluRay.x264', ['en'], 'en', false)).toBe(0)
    const rows = [row(russian, ['ru', 'en']), row('Breaking.Bad.S03.1080p.BluRay.x265-RARBG')]
    expect(selectBalancedReleases(rows, 2)[0].name).toBe(rows[1].name)
  })

  it('drops packs of extras and matched files that are extras', () => {
    expect(isExtrasRelease('Breaking Bad (2008) Season 3 S03 Extras (1080p BluRay x265 HEVC 10bit AAC 5.1 Silence)', undefined, 'Breaking Bad')).toBe(true)
    expect(isExtrasRelease('Breaking Bad - Complete Season + Extras - BluRay 1080p', 'Season 3/Breaking Bad S03E05.mkv', 'Breaking Bad')).toBe(false)
    expect(isExtrasRelease('Breaking Bad - Complete Series 1080p', 'Extras/S03E05 Audio Commentary.mkv', 'Breaking Bad')).toBe(true)
    expect(isExtrasRelease('Fargo S02 1080p WEB with Bonus Features', 'Fargo.S02E01.mkv', 'Fargo')).toBe(false)
    // A show called Extras is not its own bonus disc
    expect(isExtrasRelease('Extras S02E03 1080p BluRay x264', 'Extras.S02E03.mkv', 'Extras')).toBe(false)
    // …searched with its year, as the player does
    expect(isExtrasRelease('Extras S02E03 1080p BluRay x264', 'Extras.S02E03.1080p.BluRay.x264.mkv', 'Extras 2005')).toBe(false)
  })

  it('keeps a few H.264 1080p encodes for devices without HEVC', () => {
    expect(isLightAvc('Inception 2010 BluRay 1080p DDP 5 1 x264-hallowed')).toBe(true)
    expect(isLightAvc('The Bear S02E03 1080p WEB h264-EDITH')).toBe(true)
    expect(isLightAvc('Dune.Part.Two.2024.BluRay.1080p.TrueHD.Atmos.7.1.AVC.REMUX-FraMeSToR')).toBe(false)
    expect(isLightAvc('The.Boys.S04.1080p.x265-ELiTE')).toBe(false)
    expect(isLightAvc('Movie.2024.1080p.WEB-DL.HEVC10')).toBe(false)
    expect(isLightAvc('Movie 2024 1080p WEB-DL DDP5 1 H 265-GRP')).toBe(false)
    // A popular film's 1080p releases, all HEVC or remuxes but one H.264 encode with fewer seeders
    const heavy = Array.from({ length: 24 }, (_, i) => ({ ...row(`Dune Part Two 2024 1080p ${i % 2 ? 'BluRay REMUX AVC' : 'BluRay x265 HEVC'} ${i}`), seeders: String(100 + i) }))
    const light = row('Dune Part Two 2024 1080p WEB-DL H264 AAC')
    expect(selectBalancedReleases([...heavy, light], 20).map((r) => r.name)).toContain(light.name)
  })
})
