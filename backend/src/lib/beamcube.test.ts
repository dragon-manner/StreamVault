import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as cache from '../services/cache'
import {
  BEAMCUBE_ORIGIN,
  buildBeamcubeEmbedUrl,
  checkBeamcubeAvailability,
  checkBeamcubeBatch,
  normalizeBeamcubePayload,
  parseBeamcubeOptions,
  parseBeamcubeTarget,
  resetBeamcubeForTests,
} from './beamcube'

const realFetch = globalThis.fetch

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(async () => {
  resetBeamcubeForTests()
  await cache.beamcube.flush()
})

afterEach(async () => {
  globalThis.fetch = realFetch
  resetBeamcubeForTests()
  await cache.beamcube.flush()
})

describe('parseBeamcubeTarget', () => {
  it('accepts TMDB and IMDb movie targets', () => {
    expect(parseBeamcubeTarget({ type: 'movie', id: '550' })).toEqual({ type: 'movie', id: '550' })
    expect(parseBeamcubeTarget({ type: 'movie', id: 'tt0137523' })).toEqual({ type: 'movie', id: 'tt0137523' })
  })

  it('defaults season and episode to 1 for tv and episode to 1 for anime', () => {
    expect(parseBeamcubeTarget({ type: 'tv', id: '1396' })).toEqual({ type: 'tv', id: '1396', season: 1, episode: 1 })
    expect(parseBeamcubeTarget({ type: 'tv', id: '1396', season: '2', episode: '5' })).toEqual({ type: 'tv', id: '1396', season: 2, episode: 5 })
    expect(parseBeamcubeTarget({ type: 'anime', id: '21' })).toEqual({ type: 'anime', id: '21', episode: 1 })
    expect(parseBeamcubeTarget({ type: 'anime', id: '21', episode: '12' })).toEqual({ type: 'anime', id: '21', episode: 12 })
  })

  it('rejects bad types, ids, and episode numbers', () => {
    expect('error' in parseBeamcubeTarget({ type: 'other', id: '550' })).toBe(true)
    expect('error' in parseBeamcubeTarget({ type: 'movie', id: '../secret' })).toBe(true)
    expect('error' in parseBeamcubeTarget({ type: 'anime', id: 'tt0388629' })).toBe(true)
    expect('error' in parseBeamcubeTarget({ type: 'tv', id: '1396', season: '999', episode: '1' })).toBe(true)
    expect('error' in parseBeamcubeTarget({ type: 'tv', id: '1396', season: '1', episode: '0' })).toBe(true)
  })
})

describe('parseBeamcubeOptions & buildBeamcubeEmbedUrl', () => {
  it('builds sanitized embed URLs with options', () => {
    const opts = parseBeamcubeOptions({
      autoplay: '1',
      start: '90',
      sub: 'en',
      color: '#F1B248',
      next: '0',
      episodes: 'false',
    })
    expect(opts).toEqual({ autoplay: true, start: 90, sub: 'en', color: 'f1b248', next: false, episodes: false })
    expect(buildBeamcubeEmbedUrl({ type: 'movie', id: '550' }, opts)).toBe(
      `${BEAMCUBE_ORIGIN}/embed/movie/550?autoplay=1&start=90&sub=en&color=f1b248&next=0&episodes=0`
    )
    expect(buildBeamcubeEmbedUrl({ type: 'tv', id: '1396', season: 1, episode: 3 })).toBe(
      `${BEAMCUBE_ORIGIN}/embed/tv/1396/1/3`
    )
    expect(buildBeamcubeEmbedUrl({ type: 'anime', id: '21', episode: 7 })).toBe(
      `${BEAMCUBE_ORIGIN}/embed/anime/21/7`
    )
  })

  it('only ever names a title, even for an id nobody checked', () => {
    for (const id of ['../../admin', '550?x=1#y', '@evil.example/', '//evil.example']) {
      const url = new URL(buildBeamcubeEmbedUrl({ type: 'movie', id }))
      expect(url.origin).toBe(BEAMCUBE_ORIGIN)
      expect(url.pathname).toBe(`/embed/movie/${encodeURIComponent(id)}`)
      expect(url.search + url.hash).toBe('')
    }
  })

  it('drops invalid option values silently', () => {
    expect(parseBeamcubeOptions({ autoplay: 'yes', start: '-5', sub: 'en&evil=1', color: 'red' })).toEqual({})
  })
})

describe('normalizeBeamcubePayload', () => {
  it('maps available movie and missing payloads cleanly', () => {
    expect(
      normalizeBeamcubePayload(
        { type: 'movie', id: '550' },
        { available: true, type: 'movie', title: 'Fight Club', year: 1999, tmdb: 550, imdb: 'tt0137523', quality: '4K', added: 1790902959409 }
      )
    ).toEqual({
      available: true,
      type: 'movie',
      embedUrl: `${BEAMCUBE_ORIGIN}/embed/movie/550`,
      title: 'Fight Club',
      year: 1999,
      tmdb: 550,
      imdb: 'tt0137523',
      quality: '4K',
      added: 1790902959409,
    })

    expect(
      normalizeBeamcubePayload({ type: 'movie', id: '99999999' }, { available: false, error: 'This title could not be found.' })
    ).toEqual({
      available: false,
      type: 'movie',
      embedUrl: `${BEAMCUBE_ORIGIN}/embed/movie/99999999`,
      error: 'This title could not be found.',
    })
  })
})

describe('checkBeamcubeAvailability & checkBeamcubeBatch', () => {
  it('deduplicates concurrent requests and caches the result across different embed options', async () => {
    let calls = 0
    globalThis.fetch = (async (input: string | URL | Request) => {
      calls++
      expect(String(input)).toBe(`${BEAMCUBE_ORIGIN}/embed/movie/550.json`)
      await new Promise((r) => setTimeout(r, 30))
      return json({ available: true, type: 'movie', title: 'Fight Club', year: 1999, tmdb: 550, imdb: 'tt0137523', quality: '4K' })
    }) as unknown as typeof fetch

    const [a, b] = await Promise.all([
      checkBeamcubeAvailability({ type: 'movie', id: '550' }, { autoplay: true }),
      checkBeamcubeAvailability({ type: 'movie', id: '550' }, { color: '2563eb' }),
    ])
    expect(calls).toBe(1)
    expect(a.embedUrl).toBe(`${BEAMCUBE_ORIGIN}/embed/movie/550?autoplay=1`)
    expect(b.embedUrl).toBe(`${BEAMCUBE_ORIGIN}/embed/movie/550?color=2563eb`)
    expect(a.quality).toBe('4K')

    const c = await checkBeamcubeAvailability({ type: 'movie', id: '550' })
    expect(calls).toBe(1)
    expect(c.available).toBe(true)
    expect(c.embedUrl).toBe(`${BEAMCUBE_ORIGIN}/embed/movie/550`)
  })

  it('marks upstream failures as transient', async () => {
    globalThis.fetch = (async () => json({ error: 'boom' }, 502)) as unknown as typeof fetch
    const result = await checkBeamcubeAvailability({ type: 'movie', id: '551' })
    expect(result.available).toBe(false)
    expect(result.transient).toBe(true)
  })

  it('checks batch items in input order', async () => {
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('/movie/10.json')) {
        await new Promise((r) => setTimeout(r, 40))
        return json({ available: true, type: 'movie', title: 'Ten', quality: '4K' })
      }
      return json({ available: false, error: 'Missing' })
    }) as unknown as typeof fetch

    const results = await checkBeamcubeBatch([
      { type: 'movie', id: '10' },
      { type: 'movie', id: '11' },
    ])
    expect(results.map((r) => [r.available, r.title ?? null])).toEqual([
      [true, 'Ten'],
      [false, null],
    ])
  })
})
