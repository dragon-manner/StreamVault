/**
 * A play while Real-Debrid refuses new links to everyone (code 36, for about a
 * minute): it waits and then starts. Against a stubbed Real-Debrid. The rules
 * of the wait itself are in debridLinks.test.ts.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { preparePlayback, resetTorrentLookupForTests } from './debrid'
import { LinkNotAhead } from './debridLinks'

const HASH = 'ab'.repeat(20)
const realFetch = globalThis.fetch
const savedKey = process.env.DEBRID_API_KEY

let calls: string[]
/** Links refused before Real-Debrid gives one. */
let refusals: number

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  process.env.DEBRID_API_KEY = 'test-key'
  resetTorrentLookupForTests({ probeEveryMs: 10, aheadQuietMs: 60_000, perMinute: 600_000, burst: 100 })
  calls = []
  refusals = 0
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const path = url.pathname.replace('/rest/1.0', '')
    calls.push(`${init?.method ?? 'GET'} ${path}`)
    if (path === '/torrents') return json([{ id: 'T1', hash: HASH, status: 'downloaded' }])
    if (path === '/downloads') return json([])
    if (path === '/torrents/info/T1') {
      return json({
        id: 'T1', hash: HASH, status: 'downloaded', progress: 100,
        files: [{ id: 1, path: '/Film.2006.1080p.mkv', bytes: 2e9, selected: 1 }],
        links: ['https://real-debrid.com/d/ABCDEFGHIJKLM'],
      })
    }
    if (path === '/unrestrict/link') {
      if (refusals-- > 0) return json({ error: 'fair_usage_limit', error_code: 36 }, 447)
      return json({ id: 'ABCDEFGHIJKLM128', filename: 'Film.mkv', filesize: 2e9, mimeType: 'video/x-matroska', download: 'https://x.download.real-debrid.com/d/ABCDEFGHIJKLM/Film.mkv', streamable: 1 })
    }
    return json({})
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
  if (savedKey === undefined) delete process.env.DEBRID_API_KEY
  else process.env.DEBRID_API_KEY = savedKey
  resetTorrentLookupForTests()
})

describe('while Real-Debrid refuses new links', () => {
  it('Play waits for its link instead of failing', async () => {
    refusals = 7
    expect(await preparePlayback({ hash: HASH, mediaWaitMs: 0 })).toMatchObject({ status: 'ready', torrentId: 'T1' })
    expect(calls.filter((c) => c === 'POST /unrestrict/link')).toHaveLength(8)
  })

  it('a title page gets the release ready without its link, so Play asks for that alone', async () => {
    refusals = 1
    await preparePlayback({ hash: HASH, ahead: true, mediaWaitMs: 0 }).catch(() => {})
    calls = []
    expect(await preparePlayback({ hash: HASH, ahead: true, mediaWaitMs: 0 }).catch((e: unknown) => e)).toBeInstanceOf(LinkNotAhead)
    expect(calls).toEqual([])

    expect(await preparePlayback({ hash: HASH, mediaWaitMs: 0 })).toMatchObject({ status: 'ready' })
    expect(calls.filter((c) => !c.includes('/streaming/') && c !== 'GET /downloads')).toEqual(['POST /unrestrict/link'])
  })
})
