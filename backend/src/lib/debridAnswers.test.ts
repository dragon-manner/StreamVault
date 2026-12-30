/**
 * preparePlayback remembering what Real-Debrid answered for a finished file —
 * the second start of the same file makes no Real-Debrid calls — and not
 * waiting on slow media info.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test'
import { getMediaStreams, preparePlayback, resetTorrentLookupForTests } from './debrid'

const HASH = 'cd'.repeat(20)
const realFetch = globalThis.fetch
const savedKey = process.env.DEBRID_API_KEY
const savedBudget = process.env.DEBRID_MEDIA_INFO_BUDGET_MS

let calls: string[]
/** How long /streaming/mediaInfos takes to answer, in ms. */
let mediaDelayMs: number

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  process.env.DEBRID_API_KEY = 'test-key'
  resetTorrentLookupForTests()
  calls = []
  mediaDelayMs = 0
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const path = url.pathname.replace('/rest/1.0', '')
    calls.push(`${init?.method ?? 'GET'} ${path}`)
    if (path === '/torrents') return json([{ id: 'T1', hash: HASH, status: 'downloaded' }])
    if (path === '/torrents/info/T1') {
      return json({
        id: 'T1', hash: HASH, status: 'downloaded', progress: 100,
        files: [{ id: 1, path: '/Film.2024.1080p.WEB-DL.mkv', bytes: 2e9, selected: 1 }],
        links: ['https://real-debrid.com/d/ABC'],
      })
    }
    if (path === '/unrestrict/link') {
      return json({ id: 'ABCDEFGHIJKLM128', filename: 'Film.2024.1080p.WEB-DL.mkv', filesize: 2e9, mimeType: 'video/x-matroska', download: 'https://44-4.download.real-debrid.com/d/ABCDEFGHIJKLM128/Film.mkv', streamable: 1 })
    }
    if (path.startsWith('/streaming/mediaInfos/')) {
      await new Promise((r) => setTimeout(r, mediaDelayMs))
      return json({ duration: 7200, details: { video: { v: { codec: 'h264' } }, audio: { a: { lang: 'English', lang_iso: 'eng', codec: 'aac', channels: 2, stream: '0:1' } } } })
    }
    if (path.startsWith('/streaming/transcode/')) return json({ apple: { original: 'https://stream.real-debrid.com/t/x/original.m3u8' } })
    return json({ error: `unexpected ${path}` }, 500)
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
  if (savedKey === undefined) delete process.env.DEBRID_API_KEY
  else process.env.DEBRID_API_KEY = savedKey
  if (savedBudget === undefined) delete process.env.DEBRID_MEDIA_INFO_BUDGET_MS
  else process.env.DEBRID_MEDIA_INFO_BUDGET_MS = savedBudget
  resetTorrentLookupForTests()
})

describe('preparePlayback — the second start of a file', () => {
  it('asks Real-Debrid nothing it already answered', async () => {
    const first = await preparePlayback({ hash: HASH })
    expect(first).toMatchObject({ status: 'ready', media: { videoCodec: 'h264', duration: 7200 } })
    expect(calls.filter((c) => c.includes('/streaming/mediaInfos/'))).toHaveLength(1)

    calls = []
    const second = await preparePlayback({ hash: HASH })
    expect(second).toEqual(first)
    expect(calls).toEqual([])
  })

  it('asks again when only half of the media info came', async () => {
    const baseFetch = globalThis.fetch
    let refuse = true
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
      refuse && String(input instanceof Request ? input.url : input).includes('/streaming/transcode/')
        ? json({ error: 'unavailable_file', error_code: 24 }, 404)
        : baseFetch(input, init)) as typeof fetch

    expect(await preparePlayback({ hash: HASH })).toMatchObject({ status: 'ready', media: { videoCodec: 'h264' }, hls: null })
    refuse = false
    expect(await preparePlayback({ hash: HASH })).toMatchObject({ status: 'ready', hls: 'https://stream.real-debrid.com/t/x/original.m3u8' })
  })

  it('skips /streaming/transcode when mediaInfos already supplies modelUrl and audio', async () => {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      const path = url.pathname.replace('/rest/1.0', '')
      calls.push(`${init?.method ?? 'GET'} ${path}`)
      if (path === '/torrents') return json([{ id: 'T1', hash: HASH, status: 'downloaded' }])
      if (path === '/torrents/info/T1') {
        return json({
          id: 'T1', hash: HASH, status: 'downloaded', progress: 100,
          files: [{ id: 1, path: '/Film.2024.1080p.WEB-DL.mkv', bytes: 2e9, selected: 1 }],
          links: ['https://real-debrid.com/d/ABC'],
        })
      }
      if (path === '/unrestrict/link') {
        return json({ id: 'ABCDEFGHIJKLM128', filename: 'Film.2024.1080p.WEB-DL.mkv', filesize: 2e9, mimeType: 'video/x-matroska', download: 'https://44-4.download.real-debrid.com/d/ABCDEFGHIJKLM128/Film.mkv', streamable: 1 })
      }
      if (path.startsWith('/streaming/mediaInfos/')) {
        return json({
          duration: 7200,
          modelUrl: 'https://4.stream.real-debrid.com/t/x/{audio}/{subtitles}/{audioCodec}/{quality}.{format}',
          details: { video: { v: { codec: 'hevc' } }, audio: { eng1: { lang: 'English', lang_iso: 'eng', codec: 'eac3', channels: 6, stream: '0:1' } } },
        })
      }
      if (path.startsWith('/streaming/transcode/')) return json({ apple: { original: 'https://stream.real-debrid.com/t/x/original.m3u8' } })
      return json({ error: `unexpected ${path}` }, 500)
    }) as typeof fetch

    const answer = await preparePlayback({ hash: HASH })
    expect(answer).toMatchObject({
      status: 'ready',
      hls: 'https://4.stream.real-debrid.com/t/x/eng1/none/aac/full.m3u8',
    })
    expect(calls.filter((c) => c.includes('/streaming/transcode/'))).toHaveLength(0)
  })

  it('deduplicates concurrent torrent info and unrestrict calls for the same file', async () => {
    const baseFetch = globalThis.fetch
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      if (url.pathname.includes('/torrents/info/') || url.pathname.includes('/unrestrict/link')) {
        await new Promise((r) => setTimeout(r, 40))
      }
      return baseFetch(input, init)
    }) as typeof fetch

    const [a, b] = await Promise.all([preparePlayback({ hash: HASH }), preparePlayback({ hash: HASH })])
    expect(a).toEqual(b)
    expect(calls.filter((c) => c === 'GET /torrents/info/T1')).toHaveLength(1)
    expect(calls.filter((c) => c === 'POST /unrestrict/link')).toHaveLength(1)
  })
})

describe('preparePlayback — answering before the media info (the app reads the tracks itself)', () => {
  it('answers once the link is ready, and hands the media info over when it comes', async () => {
    mediaDelayMs = 300
    const started = Date.now()
    const early = await preparePlayback({ hash: HASH, mediaWaitMs: 0 })
    expect(Date.now() - started).toBeLessThan(200)
    expect(early).toMatchObject({ status: 'ready', mediaPending: true, media: null, hls: null, downloadId: 'ABCDEFGHIJKLM128' })

    // One media lookup, already on its way: the follow-up joins it rather than asking again
    const streams = await getMediaStreams('ABCDEFGHIJKLM128')
    expect(streams).toMatchObject({ media: { videoCodec: 'h264', duration: 7200 }, hls: 'https://stream.real-debrid.com/t/x/original.m3u8' })
    expect(calls.filter((c) => c.includes('/streaming/mediaInfos/'))).toHaveLength(1)
  })

  it('still sends media info it already has, without marking it pending', async () => {
    await preparePlayback({ hash: HASH })
    const again = await preparePlayback({ hash: HASH, mediaWaitMs: 0 })
    expect(again).toMatchObject({ status: 'ready', media: { videoCodec: 'h264' } })
    expect('mediaPending' in again).toBe(false)
  })

  it('keeps the full wait for everyone else', async () => {
    mediaDelayMs = 300
    const answer = await preparePlayback({ hash: HASH })
    expect(answer).toMatchObject({ status: 'ready', media: { videoCodec: 'h264' } })
    expect('mediaPending' in answer).toBe(false)
  })
})
