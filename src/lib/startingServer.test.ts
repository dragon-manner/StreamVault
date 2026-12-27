import { describe, expect, test } from 'bun:test'
import { DEBRID_SERVER_ID, LEGACY_TORBOX_SERVER_ID, STREAM_PROVIDER_LIST } from './config'
import { nextServer, startingServer } from './startingServer'

const film = { id: 27205, original_language: 'en', genres: [{ id: 28, name: 'Action' }] }
const anime = { id: 37854, original_language: 'ja', genres: [{ id: 16, name: 'Animation' }] }
const start = (media: typeof film, saved?: string, admin = false) => startingServer(media, 'tv', admin, saved)

describe('the server a title starts on', () => {
  test('is Altair, and Sirius for anime', () => {
    expect(start(film)).toBe('beamcube')
    expect(start(anime)).toBe('vidfast_pro')
    // A cartoon isn't anime, nor is a Japanese film
    expect(start({ ...anime, original_language: 'en' })).toBe('beamcube')
    expect(start({ ...film, original_language: 'ja' })).toBe('beamcube')
  })

  test('is the one it was watched on, while there is such a server', () => {
    expect(start(film, 'vidy')).toBe('vidy')
    expect(start(anime, 'beamcube')).toBe('beamcube')
    expect(start(film, 'gone')).toBe('beamcube')
    expect(start(anime, 'gone')).toBe('vidfast_pro')
  })

  test('is Premium for an admin only', () => {
    for (const saved of [DEBRID_SERVER_ID, LEGACY_TORBOX_SERVER_ID]) {
      expect(start(film, saved, true)).toBe(DEBRID_SERVER_ID)
      expect(start(film, saved)).toBe('beamcube')
      expect(start(anime, saved)).toBe('vidfast_pro')
    }
  })
})

describe('the server after one that doesn’t play', () => {
  const ids = STREAM_PROVIDER_LIST.map((p) => p.id)

  test('is the next in the list, and the first after the last', () => {
    expect(nextServer('beamcube')).toBe('vidfast_pro')
    expect(nextServer(ids.at(-1)!)).toBe('beamcube')
  })

  test('is never one that already didn’t, while another is left', () => {
    expect(nextServer('vidfast_pro', new Set(['beamcube', 'vidy']))).toBe('vidsrc_sh')
    expect(nextServer(ids.at(-1)!, new Set(['beamcube']))).toBe('vidfast_pro')
    expect(ids).toContain(nextServer('beamcube', new Set(ids)))
  })
})
