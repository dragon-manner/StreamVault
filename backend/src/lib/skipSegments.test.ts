import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import * as cache from '../services/cache'
import { findSkipSegments, parseSkipSegments } from './skipSegments'
import { parseSkipSegmentQuery } from '../routes/skipSegments'

describe('parseSkipSegments', () => {
  it('reads TheIntroDB segments into seconds', () => {
    // Breaking Bad S1E1, as TheIntroDB answered on 2026-12-06
    expect(
      parseSkipSegments({
        tvdb_id: 81189,
        type: 'tv',
        intro: [{ start_ms: 228626, end_ms: 246506 }],
        credits: [{ start_ms: 3432904, end_ms: null }],
      })
    ).toEqual({ intro: [{ start: 228.626, end: 246.506 }], recap: [], credits: [{ start: 3432.904, end: null }], preview: [] })
  })

  it('starts an intro with no start at 0, and drops empty or open-ended intros and recaps', () => {
    const parsed = parseSkipSegments({
      intro: [{ start_ms: null, end_ms: 29654 }],
      recap: [
        { start_ms: 0, end_ms: 0 },
        { start_ms: 5000, end_ms: null },
      ],
    })
    expect(parsed.intro).toEqual([{ start: 0, end: 29.654 }])
    expect(parsed.recap).toEqual([])
  })

  it('keeps a preview after the credits, in order', () => {
    const parsed = parseSkipSegments({
      credits: [{ start_ms: 1424843, end_ms: 1434043 }],
      preview: [{ start_ms: 1424697, end_ms: null }],
    })
    expect(parsed.credits).toEqual([{ start: 1424.843, end: 1434.043 }])
    expect(parsed.preview).toEqual([{ start: 1424.697, end: null }])
  })

  it('ignores anything that is not a segment list', () => {
    expect(parseSkipSegments(null)).toEqual({ intro: [], recap: [], credits: [], preview: [] })
    expect(parseSkipSegments({ intro: 'soon', credits: [null, { start_ms: 'x' }] })).toEqual({ intro: [], recap: [], credits: [], preview: [] })
  })
})

describe('parseSkipSegmentQuery', () => {
  it('reads an episode, with the file length', () => {
    expect(parseSkipSegmentQuery({ type: 'tv', tmdbId: '1396' }, { season: '1', episode: '2', duration: '2849.4' })).toEqual({
      tmdbId: 1396,
      mediaType: 'tv',
      season: 1,
      episode: 2,
      durationS: 2849,
    })
  })

  it('reads a film, and leaves out an unusable length', () => {
    expect(parseSkipSegmentQuery({ type: 'movie', tmdbId: '157336' }, { duration: '-5' })).toEqual({
      tmdbId: 157336,
      mediaType: 'movie',
      season: undefined,
      episode: undefined,
      durationS: undefined,
    })
  })

  it('refuses a bad type, id, or an episode without its numbers', () => {
    expect(parseSkipSegmentQuery({ type: 'person', tmdbId: '1' }, {})).toHaveProperty('error')
    expect(parseSkipSegmentQuery({ type: 'movie', tmdbId: '0' }, {})).toHaveProperty('error')
    expect(parseSkipSegmentQuery({ type: 'movie', tmdbId: '12abc' }, {})).toHaveProperty('error')
    expect(parseSkipSegmentQuery({ type: 'tv', tmdbId: '1396' }, { season: '1' })).toHaveProperty('error')
  })
})

describe('findSkipSegments', () => {
  const realFetch = globalThis.fetch
  beforeEach(async () => {
    await cache.skipSegments.flush()
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('asks TheIntroDB once, then answers from the cache', async () => {
    const calls: string[] = []
    globalThis.fetch = mock(async (url: string | URL | Request) => {
      calls.push(String(url))
      return new Response(JSON.stringify({ intro: [{ start_ms: 54995, end_ms: 160920 }] }), { status: 200 })
    }) as unknown as typeof fetch
    const q = { tmdbId: 95479, mediaType: 'tv' as const, season: 1, episode: 1, durationS: 1440 }
    const first = await findSkipSegments(q)
    const second = await findSkipSegments(q)
    expect(first.intro).toEqual([{ start: 54.995, end: 160.92 }])
    expect(second).toEqual(first)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('tmdb_id=95479')
    expect(calls[0]).toContain('season=1')
    expect(calls[0]).toContain('duration_ms=1440000')
  })

  it('answers nothing, not an error, when TheIntroDB refuses or is unreachable', async () => {
    globalThis.fetch = mock(async () => new Response('slow down', { status: 429 })) as unknown as typeof fetch
    expect(await findSkipSegments({ tmdbId: 1, mediaType: 'movie' })).toEqual({ intro: [], recap: [], credits: [], preview: [] })
    globalThis.fetch = mock(async () => {
      throw new Error('ECONNRESET')
    }) as unknown as typeof fetch
    expect(await findSkipSegments({ tmdbId: 2, mediaType: 'movie' })).toEqual({ intro: [], recap: [], credits: [], preview: [] })
  })
})
