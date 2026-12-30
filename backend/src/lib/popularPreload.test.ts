/**
 * The popular films' preload: which films, what it leaves in the Real-Debrid
 * account, and that it takes out only what it put in.
 */

import { describe, it, expect, beforeEach } from 'bun:test'
import * as cache from '../services/cache'
import { DebridError, type DebridRelease, type HoldOwner, type HoldResult } from './debrid'
import { LinkNotAhead } from './debridLinks'
import { filmAudio, forgotten, interleave, popularFilms, preloadEnabled, preloadPopularFilms, HELD_FILMS, type HeldTorrent, type PreloadDeps } from './popularPreload'

/** Unique per run: the "searched lately" stamps are cached, in Redis when one is running. */
const RUN = Date.now()
const imdbOf = (id: number) => `tt${RUN}${id}`
const hashOf = (id: number, n = 0) => `${id}${n}`.padStart(40, '0')

const release = (id: number, n: number, name: string, cached = true): DebridRelease =>
  ({ id: hashOf(id, n), info_hash: hashOf(id, n).toUpperCase(), name, seeders: '50', leechers: '0', size: String(3e9), num_files: '1', username: 'torrentio', added: '0', category: '207', cached }) as DebridRelease

let searches: Array<Parameters<PreloadDeps['search']>[0]>
let holds: string[]
let removed: string[]
let linked: string[]
/** The torrents written down, by id. */
let rows: Map<string, HeldTorrent>
let deps: PreloadDeps

const lists = (...ids: number[]) => async () => ({ ids, complete: true })

/** Real-Debrid adding a release, as holdRelease does it: told to the owner first, taken out again if that fails. */
const add = async (hash: string, owner: HoldOwner = {}): Promise<HoldResult> => {
  const torrentId = `T${hash}`
  try {
    await owner.onAdded?.(torrentId)
  } catch (err) {
    removed.push(torrentId)
    await owner.onDropped?.(torrentId)
    throw err
  }
  return { status: 'held', torrentId }
}

beforeEach(() => {
  searches = []
  holds = []
  removed = []
  linked = []
  rows = new Map()
  deps = {
    films: lists(1, 2),
    fetchTmdb: async (endpoint) => {
      const id = Number(endpoint.split('/')[2])
      return { title: `Film: ${id}`, imdb_id: imdbOf(id), release_date: '2026-05-01', runtime: 120, original_language: 'en', genres: [] }
    },
    search: async (params) => {
      searches.push(params)
      const id = Number(params.title.split(' ').slice(-2)[0])
      return [release(id, 0, `Film.${id}.2026.1080p.WEB-DL.x264-A`)]
    },
    hold: async ({ hash }, owner) => {
      holds.push(hash)
      return add(hash, owner)
    },
    link: async ({ info_hash }) => void linked.push(info_hash.toLowerCase()),
    remove: async (id) => void removed.push(id),
    load: async () => [...rows.values()],
    save: async (torrents) => {
      for (const t of torrents) rows.set(t.id, t)
      return true
    },
    forget: async (id) => void rows.delete(id),
    unwritten: new Map(),
    pause: async () => {},
    stopped: () => false,
  }
})

describe('preloadPopularFilms', () => {
  it('searches each film as the player does and holds its first release', async () => {
    const summary = await preloadPopularFilms(deps)
    expect(summary).toMatchObject({ films: 2, searched: 2, held: 2, added: 2, removed: 0 })
    expect(searches[0]).toMatchObject({ title: 'Film  1 2026', imdbId: imdbOf(1), mediaType: 'movie', limit: 25, audioLang: 'en' })
    expect(searches[0].renew).toBe(true)
    expect(holds).toEqual([hashOf(1), hashOf(2)])
    expect([...rows.values()].map((t) => [t.hash, t.film])).toEqual([[hashOf(1), 1], [hashOf(2), 2]])
  })

  it('does not ask the indexers again within the round', async () => {
    deps.films = lists(3)
    await preloadPopularFilms(deps)
    await preloadPopularFilms(deps)
    expect(searches.map((s) => s.renew === true)).toEqual([true, false])
    await cache.debrid.del(`preloaded:${imdbOf(3)}`)
  })

  it('holds a release for each kind of device when they would play different ones', async () => {
    deps.films = lists(4)
    deps.search = async () => [release(4, 0, 'Film.4.2026.1080p.x265-A'), { ...release(4, 1, 'Film.4.2026.1080p.x264-B'), seeders: '10' }]
    await preloadPopularFilms(deps)
    expect(holds.sort()).toEqual([hashOf(4, 0), hashOf(4, 1)])
  })

  it('goes on to the next release when Real-Debrid refuses one or no longer has it', async () => {
    deps.films = lists(5)
    deps.search = async () => ['A', 'B', 'C'].map((g, n) => ({ ...release(5, n, `Film.5.2026.1080p.x264-${g}`), seeders: String(90 - n) }))
    deps.hold = async ({ hash }, owner) => {
      holds.push(hash)
      if (hash === hashOf(5, 0)) throw new DebridError('infringing_file', 451, 35)
      return hash === hashOf(5, 1) ? { status: 'not-cached' } : add(hash, owner)
    }
    expect(await preloadPopularFilms(deps)).toMatchObject({ held: 1, added: 1 })
    expect(holds).toEqual([hashOf(5, 0), hashOf(5, 1), hashOf(5, 2)])
  })

  it('never holds a cinema recording or a release Real-Debrid does not have', async () => {
    deps.films = lists(6)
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
    deps.films = lists(...Array.from({ length: HELD_FILMS + 5 }, (_, i) => 100 + i))
    expect(await preloadPopularFilms(deps)).toMatchObject({ films: HELD_FILMS + 5, held: HELD_FILMS })
  })

  it('adds nothing to the account when its record cannot be read, and holds what viewers brought there', async () => {
    deps.films = lists(1, 2)
    deps.search = async ({ title }) => {
      const id = Number(title.split(' ').slice(-2)[0])
      return [release(id, 0, `Film.${id}.2026.1080p.WEB-DL.x264-A`), { ...release(id, 1, `Film.${id}.2026.1080p.WEB-DL.x264-B`), seeders: '10' }]
    }
    deps.load = async () => null
    deps.hold = async ({ hash }, _owner, options) => {
      holds.push(hash)
      expect(options?.onlyExisting).toBe(true)
      return hash === hashOf(2) ? { status: 'held', torrentId: 'T2' } : { status: 'absent' }
    }
    expect(await preloadPopularFilms(deps)).toMatchObject({ held: 1, linked: 1, added: 0, noRecord: true })
    // Film 1's second choice isn't what the app would play: not asked about
    expect(holds).toEqual([hashOf(1), hashOf(2)])
    expect(linked).toEqual([hashOf(2)])
  })

  it('has the links of what it holds waiting too, most popular first, when there is room', async () => {
    let full = 2
    deps.link = async ({ info_hash }) => {
      if (full-- > 0) throw new LinkNotAhead()
      linked.push(info_hash.toLowerCase())
    }
    expect(await preloadPopularFilms(deps)).toMatchObject({ held: 2, linked: 2 })
    expect(linked).toEqual([hashOf(1), hashOf(2)])
  })

  it('passes over a file Real-Debrid will not give a link for, and does not try for ever', async () => {
    deps.link = async ({ info_hash }) => {
      if (info_hash.toLowerCase() === hashOf(1)) throw new DebridError('unavailable_file', 503, 19)
      linked.push(info_hash.toLowerCase())
    }
    expect(await preloadPopularFilms(deps)).toMatchObject({ linked: 1 })
    expect(linked).toEqual([hashOf(2)])

    let tries = 0
    deps.link = async () => {
      tries++
      throw new LinkNotAhead()
    }
    expect(await preloadPopularFilms(deps)).toMatchObject({ linked: 0 })
    expect(tries).toBeLessThanOrEqual(100)
  })

  it('stops where it is when the server shuts down', async () => {
    let stop = false
    deps.stopped = () => stop
    deps.hold = async ({ hash }, owner) => {
      holds.push(hash)
      stop = true
      return add(hash, owner)
    }
    await preloadPopularFilms(deps)
    expect(holds).toHaveLength(1)
    expect(rows.size).toBe(1)
  })
})

describe('what the preload knows it added', () => {
  it('is written down before the next release is asked for', async () => {
    deps.films = lists(4)
    deps.search = async () => [release(4, 0, 'Film.4.2026.1080p.x265-A'), { ...release(4, 1, 'Film.4.2026.1080p.x264-B'), seeders: '10' }]
    const written: number[] = []
    deps.hold = async ({ hash }, owner) => {
      written.push(rows.size)
      return add(hash, owner)
    }
    await preloadPopularFilms(deps)
    expect(written).toEqual([0, 1])
  })

  it('is taken out again when it could not be written down, and nothing more is added', async () => {
    deps.save = async () => false
    expect(await preloadPopularFilms(deps)).toMatchObject({ added: 0, held: 0, stoppedBy: 'the record is unavailable' })
    expect(removed).toEqual([`T${hashOf(1)}`])
    expect(deps.unwritten.size).toBe(0)
  })

  it('is written down the next round when Real-Debrid would not take it out either', async () => {
    const save = deps.save
    deps.save = async () => false
    deps.hold = async ({ hash }, owner) => {
      await owner?.onAdded?.(`T${hash}`)
      return { status: 'held', torrentId: `T${hash}` }
    }
    await preloadPopularFilms(deps)
    expect([...deps.unwritten.keys()]).toEqual([`T${hashOf(1)}`])

    deps.save = save
    deps.films = lists()
    await preloadPopularFilms(deps)
    expect([...rows.keys()]).toEqual([`T${hashOf(1)}`])
    expect(deps.unwritten.size).toBe(0)
  })

  it('leaves out a torrent that was in the account already', async () => {
    deps.hold = async ({ hash }) => ({ status: 'held', torrentId: `T${hash}` })
    expect(await preloadPopularFilms(deps)).toMatchObject({ held: 2, added: 0 })
    expect(rows.size).toBe(0)
  })

  it('forgets a release that was taken out again', async () => {
    deps.films = lists(1)
    deps.hold = async ({ hash }, owner) => {
      await owner?.onAdded?.(`T${hash}`)
      await owner?.onDropped?.(`T${hash}`)
      return { status: 'not-cached' }
    }
    expect(await preloadPopularFilms(deps)).toMatchObject({ held: 0, added: 0 })
    expect(rows.size).toBe(0)
  })
})

describe('what the preload takes out of the account', () => {
  const day = 24 * 60 * 60_000
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
  const torrent = (id: string, film: number, age: number): HeldTorrent => ({ id, hash: id, film, wantedAt: ago(age) })
  const write = (...torrents: HeldTorrent[]) => {
    for (const t of torrents) rows.set(t.id, t)
  }

  it('removes only what it added for films off the lists for days', async () => {
    write(torrent('OLD', 90, 4 * day), torrent('RECENT', 91, day))
    expect(await preloadPopularFilms(deps)).toMatchObject({ removed: 1 })
    expect(removed).toEqual(['OLD'])
    expect(rows.has('OLD')).toBe(false)
    expect(rows.has('RECENT')).toBe(true)
  })

  it('keeps the torrents of a film still on the lists, though it is no longer held or another release is', async () => {
    const low = HELD_FILMS + 3
    deps.films = lists(...Array.from({ length: low }, (_, i) => i + 1))
    write(torrent('LOWER', low, 9 * day), torrent('OTHER', 1, 9 * day))
    expect(await preloadPopularFilms(deps)).toMatchObject({ removed: 0 })
    expect(Date.now() - Date.parse(rows.get('LOWER')!.wantedAt)).toBeLessThan(60_000)
    expect(rows.has('OTHER')).toBe(true)
  })

  it('removes nothing when a list did not answer', async () => {
    write(torrent('OLD', 90, 9 * day))
    deps.films = async () => ({ ids: [], complete: false })
    expect(await preloadPopularFilms(deps)).toMatchObject({ removed: 0, listsMissing: true })
    expect(removed).toEqual([])
    expect(rows.has('OLD')).toBe(true)
  })

  it('forgets one already gone, and tries one that would not go again later', async () => {
    deps.films = lists()
    write(torrent('GONE', 90, 4 * day), torrent('STUCK', 91, 4 * day), torrent('OLD', 92, 4 * day))
    deps.remove = async (id) => {
      if (id === 'GONE') throw new DebridError('unknown', 404, 7)
      if (id === 'STUCK') throw new DebridError('odd', 400, 2)
    }
    expect(await preloadPopularFilms(deps)).toMatchObject({ removed: 2 })
    expect([...rows.keys()]).toEqual(['STUCK'])
  })

  it('stops removing when Real-Debrid is in trouble or the server shuts down', async () => {
    deps.films = lists()
    write(torrent('A', 90, 4 * day), torrent('B', 91, 4 * day))
    let asked = 0
    deps.remove = async () => {
      asked++
      throw new DebridError('busy', 429, 34)
    }
    expect(await preloadPopularFilms(deps)).toMatchObject({ removed: 0, stoppedBy: 'busy' })
    expect(asked).toBe(1)

    deps.remove = async () => {
      deps.stopped = () => true
    }
    expect(await preloadPopularFilms(deps)).toMatchObject({ removed: 1 })
    expect(rows.size).toBe(1)
  })

  it('goes by the film, not by when its torrent was last held', () => {
    const held = [torrent('a', 1, 4 * day), torrent('b', 2, 4 * day), torrent('c', 3, day)]
    expect(forgotten(held, new Set([1]), Date.now()).map((t) => t.id)).toEqual(['b'])
  })
})

describe('which films', () => {
  it('takes the lists in turn, each film once', () => {
    expect(interleave([[1, 2, 3], [2, 4], []], 10)).toEqual([1, 2, 4, 3])
    expect(interleave([[1, 2, 3], [4, 5]], 3)).toEqual([1, 4, 2])
  })

  const netflixDown = async <T>(run: () => Promise<T>): Promise<T> => {
    const realFetch = globalThis.fetch
    globalThis.fetch = (async () => new Response('', { status: 500 })) as unknown as typeof fetch
    try {
      return await run()
    } finally {
      globalThis.fetch = realFetch
    }
  }

  it('leaves out films not released yet, and does without a list that fails', async () => {
    const fetchTmdb = async (endpoint: string) => {
      if (endpoint.startsWith('/trending')) return { results: [{ id: 1, release_date: '2026-01-01', vote_count: 90 }, { id: 2, release_date: '2027-06-01', vote_count: 90 }, { id: 3, release_date: '2026-01-01', vote_count: 2 }] }
      if (endpoint.includes('with_original_language=hi')) throw new Error('TMDB down')
      if (endpoint.startsWith('/discover')) return { results: [{ id: 5, release_date: '2025-01-01' }, { id: 6 }] }
      return { results: [] }
    }
    expect(await netflixDown(() => popularFilms(fetchTmdb, 40, new Date('2026-12-27')))).toEqual({ ids: [1, 5], complete: false })
  })

  it("takes TMDB's empty answers, which is how its failures look, as lists that did not answer", async () => {
    expect(await netflixDown(() => popularFilms(async () => ({ results: [] })))).toEqual({ ids: [], complete: false })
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
