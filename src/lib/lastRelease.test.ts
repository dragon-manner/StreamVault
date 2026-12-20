import { describe, it, expect } from 'bun:test'
import { releaseGroup } from './lastRelease'
import { continuityRank, rankReleasesForPlayback } from './releasePlayback'
import type { DebridRelease } from './debridApi'

const release = (name: string, hash = name): DebridRelease => ({
  id: hash,
  name,
  info_hash: hash,
  seeders: '10',
  leechers: '0',
  size: '1000000000',
  num_files: '1',
  username: 'torrentio',
  added: '0',
  category: '208',
  cached: true,
})

describe('the release a series continues from', () => {
  it('reads the group that made a release', () => {
    expect(releaseGroup('The.Bear.S02.COMPLETE.1080p.HULU.WEB.h264-EDITH[TGx]')).toBe('EDITH')
    expect(releaseGroup('The Bear S02E03 1080p WEB h264-EDITH')).toBe('EDITH')
    expect(releaseGroup('Breaking Bad (2008) Season 1-5 S01-S05 (1080p BluRay x265 HEVC 10bit AAC 5 1 Silence)')).toBe('SILENCE')
    expect(releaseGroup('Stranger Things - Season 1 to 4 - Mp4 x264 AC3 1080p')).toBeNull()
    expect(releaseGroup('Show (2020) (1080p WEB x264 AAC)')).toBeNull()
    // A format after the last dash isn't a group
    expect(releaseGroup('Show.S01E01.1080p.WEB-DL')).toBeNull()
  })

  it('prefers the same pack, then the same group at the same quality', () => {
    const from = { hash: 'PACK', name: 'Fargo.S02.1080p.BluRay.x264-ROVERS' }
    expect(continuityRank(release('Fargo.S02.1080p.BluRay.x264-ROVERS', 'pack'), from)).toBe(0)
    expect(continuityRank(release('Fargo.S02E04.1080p.BluRay.x264-ROVERS', 'other'), from)).toBe(1)
    expect(continuityRank(release('Fargo.S02E04.720p.BluRay.x264-ROVERS', 'other'), from)).toBe(2)
    expect(continuityRank(release('Fargo.S02E04.1080p.WEB.h264-EDITH', 'x'), from)).toBe(2)
    expect(continuityRank(release('Fargo.S02E04.1080p.WEB.h264-EDITH', 'x'), null)).toBe(2)
  })

  it('keeps the quality first, and among equals plays on from the last episode', () => {
    const support = { hevc: false, av1: false }
    const from = { hash: 'PACK', name: 'Severance.S02.1080p.WEB.h264-SuccessfulCrab' }
    const popular = { ...release('Severance S02E02 1080p WEB H264-NTb', 'ntb'), seeders: '500' }
    const pack = release('Severance.S02.1080p.WEB.h264-SuccessfulCrab', 'pack')
    const sd = release('Severance.S02E02.720p.WEB.h264-SuccessfulCrab', 'sd')
    const ranked = rankReleasesForPlayback([popular, sd, pack], support, { continueFrom: from })
    expect(ranked.map((r) => r.info_hash)).toEqual(['pack', 'ntb', 'sd'])
    // With nothing to continue from, seeders decide
    expect(rankReleasesForPlayback([popular, sd, pack], support)[0].info_hash).toBe('ntb')
  })
})
