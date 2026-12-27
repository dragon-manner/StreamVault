/**
 * The popular films' preload: which films, what it leaves in the Real-Debrid
 * account, and that it takes out only what it put in.
 */

import { describe, it, expect, beforeEach } from 'bun:test'
import * as cache from '../services/cache'
import { DebridError, type DebridRelease, type HoldResult } from './debrid'
import { filmAudio, interleave, popularFilms, preloadEnabled, preloadPopularFilms, sortHeld, HELD_FILMS, type HeldTorrent, type PreloadDeps } from './popularPreload'

/** Unique per run: the "searched lately" stamps are cached, in Redis when one is running. */
const RUN = Date.now()
const imdbOf = (id: number) => `tt${RUN}${id}`
const hashOf = (id: number, n = 0) => `${id}${n}`.padStart(40, '0')

const release = (id: number, n: number, name: string, cached = true): DebridRelease =>
  ({ id: hashOf(id, n), info_hash: hashOf(id, n).toUpperCase(), name, seeders: '50', leechers: '0', size: String(3e9), num_files: '1', username: 'torrentio', added: '0', category: '207', cached }) as DebridRelease

let searches: Array<Parameters<PreloadDeps['search']>[0]>
let holds: string[]
let removed: string[]
let saved: HeldTorrent[]
let deps: PreloadDeps

beforeEach(() => {
  searches = []
  holds = []
  removed = []
  saved = []
  deps = {
    films: async () => [1, 2],
    fetchTmdb: async (endpoint) => {
      const id = Number(endpoint.split('/')[2])
      return { title: `Film: ${id}`, imdb_id: imdbOf(id), release_date: '2026-05-01', runtime: 120, original_language: 'en', genres: [] }
    },
    search: async (params) => {
      searches.push(params)
      const id = Number(params.title.split(' ').slice(-2)[0])
      return [release(id, 0, `Film.${id}.2026.1080p.WEB-DL.x264-A`)]
    },
    hold: async ({ hash }): Promise<HoldResult> => {
      holds.push(hash)
      return { status: 'held', torrentId: `T${hash}`, added: true }
    },
    remove: async (id) => void removed.push(id),
    load: async () => [],
    save: async (held) => {
      saved = held
      return true
    },
    pause: async () => {},
    stopped: () => false,
  }
})

describe('preloadPopularFilms', () => {
  it('searches each film as the player does and holds its first release', async () => {
    const summary = await preloadPopularFilms(deps)
    expect(summary).toMatchObject({ films: 2, searched: 2, held: 2, added: 2, removed: 0 })
    expect(searches[0]).toMatchObject({ title: 'Film  1 2026', imdbId: imdbOf(1), mediaType: 'movie', limit: 25, audioLang: 'en' })
    expect(searches[0].renewForS).toBeGreaterThan(2 * 60 * 60)
    expect(holds).toEqual([hashOf(1), hashOf(2)])
    expect(saved.map((t) => t.hash)).toEqual([hashOf(1), hashOf(2)])
  })

  it('does not ask the indexers again within the round', async () => {
    deps.films = async () => [3]
    await preloadPopularFilms(deps)
    await preloadPopularFilms(deps)
    expect(searches.map((s) => s.renewForS !== undefined)).toEqual([true, false])
    await cache.debrid.del(`preloaded:${imdbOf(3)}`)
  })

  it('holds a release for each kind of device when they would play different ones', async () => {
    deps.films = async () => [4]
    deps.search = async () => [release(4, 0, 'Film.4.2026.1080p.x265-A'), { ...release(4, 1, 'Film.4.2026.1080p.x264-B'), seeders: '10' }]
    await preloadPopularFilms(deps)
    expect(holds.sort()).toEqual([hashOf(4, 0), hashOf(4, 1)])
  })

  it('goes on to the next release when Real-Debrid refuses one or no longer has it', async () => {
    deps.films = async () => [5]
    deps.search = async () => ['A', 'B', 'C'].map((g, n) => ({ ...release(5, n, `Film.5.2026.1080p.x264-${g}`), seeders: String(90 - n) }))
    deps.hold = async ({ hash }) => {
      holds.push(hash)
      if (hash === hashOf(5, 0)) throw new DebridError('infringing_file', 451, 35)
      return hash === hashOf(5, 1) ? { status: 'not-cached' } : { status: 'held', torrentId: 'T5', added: true }
    }
    expect(await preloadPopularFilms(deps)).toMatchObject({ held: 1, added: 1 })
    expect(holds).toEqual([hashOf(5, 0), hashOf(5, 1), hashOf(5, 2)])
  })

  it('never holds a cinema recording or a release Real-Debrid does not have', async () => {
    deps.films = async () => [6]
    deps.search = async () => [release(6, 0, 'Film.6.2026.1080p.HDCAM.x264'), release(6, 1, 'Film.6.2026.1080p.WEB-DL.x264', false)]
    await preloadPopularFilms(deps)
    expect(holds).toEqual([])
  })

  it('leaves Real-Debrid alone for the rest of the round once it is in trouble, and still searches', async () => {
    for (const err of [new DebridError('busy', 429, 34), new DebridError('bad_token', 401, 8), new DebridError('down', 503), new TypeError('fetch failed')]) {
      holds = []
      searches = []
      deps.hold = async ({ hash }) => {
        holds.push(hash)
        throw err
      }
      expect((await preloadPopularFilms(deps)).stoppedBy).toBe(err.message)
      expect(holds).toHaveLength(1)
      expect(searches).toHaveLength(2)
    }
  })

  it('holds only the first films of the list', async () => {
    deps.films = async () => Array.from({ length: HELD_FILMS + 5 }, (_, i) => 100 + i)
    expect(await preloadPopularFilms(deps)).toMatchObject({ films: HELD_FILMS + 5, held: HELD_FILMS })
  })

  it('adds nothing to the account when it could not write it down', async () => {
    deps.load = async () => null
    expect(await preloadPopularFilms(deps)).toMatchObject({ held: 0, stoppedBy: 'record unavailable' })
    expect(holds).toEqual([])

    deps.load = async () => []
    deps.save = async () => false
    await preloadPopularFilms(deps)
    expect(holds).toEqual([hashOf(1)])
    expect(removed).toEqual([`T${hashOf(1)}`])
  })
})

describe('what the preload takes out of the account', () => {
  const day = 24 * 60 * 60_000
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

  it('removes only torrents it added whose film has been off the lists for days', async () => {
    deps.films = async () => [1]
    deps.load = async () => [
      { id: 'OLD', hash: 'a', wantedAt: ago(4 * day) },
      { id: 'RECENT', hash: 'b', wantedAt: ago(day) },
      // Still popular: held again this round, so kept however old
      { id: `T${hashOf(1)}`, hash: hashOf(1), wantedAt: ago(9 * day) },
    ]
    deps.hold = async ({ hash }) => ({ status: 'held', torrentId: `T${hash}`, added: false })
    expect(await preloadPopularFilms(deps)).toMatchObject({ removed: 1, added: 0 })
    expect(removed).toEqual(['OLD'])
    expect(saved.map((t) => t.id).sort()).toEqual(['RECENT', `T${hashOf(1)}`].sort())
  })

  it("never writes down a torrent that was in the account already, so it can't remove it", async () => {
    deps.hold = async ({ hash }) => ({ status: 'held', torrentId: `T${hash}`, added: false })
    await preloadPopularFilms(deps)
    expect(saved).toEqual([])
  })

  it('tries again next round when a removal fails, unless the torrent is gone', async () => {
    deps.films = async () => []
    deps.load = async () => [{ id: 'GONE', hash: 'a', wantedAt: ago(4 * day) }, { id: 'STUCK', hash: 'b', wantedAt: ago(4 * day) }]
    deps.remove = async (id) => {
      throw id === 'GONE' ? new DebridError('unknown', 404, 7) : new DebridError('down', 503)
    }
    expect(await preloadPopularFilms(deps)).toMatchObject({ removed: 1 })
    expect(saved.map((t) => t.id)).toEqual(['STUCK'])
  })

  it('splits the record by how long a film has been off the lists', () => {
    const now = Date.now()
    const { keep, drop } = sortHeld([{ id: 'a', hash: 'a', wantedAt: ago(day) }, { id: 'b', hash: 'b', wantedAt: ago(4 * day) }], now)
    expect([keep[0].id, drop[0].id]).toEqual(['a', 'b'])
  })
})

describe('which films', () => {
  it('takes the lists in turn, each film once', () => {
    expect(interleave([[1, 2, 3], [2, 4], []], 10)).toEqual([1, 2, 4, 3])
    expect(interleave([[1, 2, 3], [4, 5]], 3)).toEqual([1, 4, 2])
  })

  it('leaves out films not released yet, and does without a list that fails', async () => {
    const fetchTmdb = async (endpoint: string) => {
      if (endpoint.startsWith('/trending')) return { results: [{ id: 1, release_date: '2026-01-01', vote_count: 90 }, { id: 2, release_date: '2027-06-01', vote_count: 90 }, { id: 3, release_date: '2026-01-01', vote_count: 2 }] }
      if (endpoint.includes('with_original_language=hi')) throw new Error('TMDB down')
      if (endpoint.startsWith('/discover')) return { results: [{ id: 5, release_date: '2025-01-01' }, { id: 6 }] }
      return { results: [] }
    }
    const realFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response('', { status: 500 })) as unknown as typeof fetch // Netflix's list
    try {
      expect(await popularFilms(fetchTmdb, 40, new Date('2026-12-27'))).toEqual([1, 5])
    } finally {
      globalThis.fetch = realFetch
    }
  })

  it('knows the language each plays in', () => {
    expect(filmAudio({ original_language: 'hi' })).toEqual({ audioLang: 'hi', audioBase: 'en' })
    expect(filmAudio({ original_language: 'ko' })).toEqual({ audioLang: 'en', audioBase: 'en' })
    expect(filmAudio({ original_language: 'ja', genres: [{ id: 16 }] })).toEqual({ audioLang: 'ja', audioBase: 'ja' })
  })
})

describe('preloadEnabled', () => {
  it('runs in production with a key, elsewhere only when asked', () => {
    expect(preloadEnabled({ DEBRID_API_KEY: 'k', NODE_ENV: 'production' })).toBe(true)
    expect(preloadEnabled({ DEBRID_API_KEY: 'k', RENDER: 'true' })).toBe(true)
    expect(preloadEnabled({ DEBRID_API_KEY: 'k' })).toBe(false)
    expect(preloadEnabled({ DEBRID_API_KEY: 'k', PREMIUM_PRELOAD: 'on' })).toBe(true)
    expect(preloadEnabled({ DEBRID_API_KEY: 'k', NODE_ENV: 'production', PREMIUM_PRELOAD: 'off' })).toBe(false)
    expect(preloadEnabled({ NODE_ENV: 'production' })).toBe(false)
  })
})
