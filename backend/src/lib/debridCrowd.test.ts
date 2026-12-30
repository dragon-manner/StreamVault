/**
 * Many people at once, against a stubbed Real-Debrid: a film nobody has played
 * yet is opened once for all of them, and what's found out about a release is
 * found out once.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import * as cache from '../services/cache'
import { getAccountStatus, isReleaseOpen, preparePlayback, resetTorrentLookupForTests, searchMediaReleases, setPaceForTests, setThrottleBackoffForTests, DebridError } from './debrid'
import { LinkNotAhead } from './debridLinks'

const HASH = 'cd'.repeat(20)
const OTHER = 'ef'.repeat(20)
const realFetch = globalThis.fetch
const savedKey = process.env.DEBRID_API_KEY

let calls: string[]
/** What becomes of a release once its files are selected. */
let statusAfterSelect: 'downloaded' | 'downloading'
let refuseMagnet: { status: number; code: number } | null
let account: Map<string, { id: string; hash: string; status: string }>

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const count = (call: string) => calls.filter((c) => c.startsWith(call)).length

beforeEach(() => {
  process.env.DEBRID_API_KEY = 'test-key'
  resetTorrentLookupForTests({}, { perMinute: 60_000, burst: 1000 })
  setThrottleBackoffForTests([0, 0, 0])
  calls = []
  statusAfterSelect = 'downloaded'
  refuseMagnet = null
  account = new Map()
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.pathname.includes('/stream/movie/')) {
      const streams = [HASH, OTHER].map((infoHash, i) => ({ name: '[RD+] Torrentio\n1080p', title: `Film.2026.1080p.x264-V${i}\n👤 5${9 - i} 💾 2 GB`, infoHash, fileIdx: 0 }))
      return json({ streams })
    }
    if (url.hostname !== 'api.real-debrid.com') return json([])
    const path = url.pathname.replace('/rest/1.0', '')
    calls.push(`${init?.method ?? 'GET'} ${path}`)
    await new Promise((resolve) => setTimeout(resolve, 3))
    const id = path.split('/').pop() ?? ''
    if (path === '/torrents' || path === '/downloads') return json([])
    if (path === '/torrents/addMagnet') {
      if (refuseMagnet) return json({ error: 'infringing_file', error_code: refuseMagnet.code }, refuseMagnet.status)
      const hash = /btih:([0-9a-f]{40})/.exec(new URLSearchParams(String(init?.body)).get('magnet') ?? '')?.[1] ?? ''
      const torrent = { id: `T${account.size + 1}`, hash, status: 'waiting_files_selection' }
      account.set(torrent.id, torrent)
      return json({ id: torrent.id })
    }
    if (path.startsWith('/torrents/selectFiles/')) {
      const torrent = account.get(id)
      if (torrent) torrent.status = statusAfterSelect
      return new Response(null, { status: 204 })
    }
    if (path.startsWith('/torrents/delete/')) {
      return account.delete(id) ? new Response(null, { status: 204 }) : json({ error: 'unknown_ressource', error_code: 7 }, 404)
    }
    if (path.startsWith('/torrents/info/')) {
      const torrent = account.get(id)
      if (!torrent) return json({ error: 'unknown_ressource', error_code: 7 }, 404)
      return json({ ...torrent, progress: 100, files: [{ id: 1, path: '/Film.2026.1080p.mkv', bytes: 2e9, selected: 1 }], links: [`https://real-debrid.com/d/${torrent.hash.slice(0, 13).toUpperCase()}`] })
    }
    if (path === '/unrestrict/link') {
      const link = new URLSearchParams(String(init?.body)).get('link') ?? ''
      const key = link.split('/').pop() ?? ''
      return json({ id: `${key}128`, link, filename: 'Film.mkv', filesize: 2e9, mimeType: 'video/x-matroska', download: `https://x.download.real-debrid.com/d/${key}/Film.mkv`, streamable: 1 })
    }
    return json({})
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
  if (savedKey === undefined) delete process.env.DEBRID_API_KEY
  else process.env.DEBRID_API_KEY = savedKey
  setThrottleBackoffForTests([1000, 2500, 4500])
  resetTorrentLookupForTests()
})

const crowd = <T>(people: number, does: () => Promise<T>) => Promise.all(Array.from({ length: people }, does))

describe('a crowd on a film nobody has played yet', () => {
  it('opens it once: one copy in the account, one link, everyone plays', async () => {
    const results = await crowd(500, () => preparePlayback({ hash: HASH, instantOnly: true, mediaWaitMs: 0 }))
    expect(results.every((r) => r.status === 'ready')).toBe(true)
    expect(new Set(results.map((r) => r.status === 'ready' && r.directUrl)).size).toBe(1)
    expect([count('POST /torrents/addMagnet'), count('POST /torrents/selectFiles'), count('POST /unrestrict/link')]).toEqual([1, 1, 1])
    expect(account.size).toBe(1)
    expect(isReleaseOpen(HASH.toUpperCase())).toBe(true)
  })

  it('costs Real-Debrid nothing for those who come later', async () => {
    await preparePlayback({ hash: HASH, instantOnly: true, mediaWaitMs: 0 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    calls = []
    await crowd(200, () => preparePlayback({ hash: HASH, instantOnly: true, mediaWaitMs: 0 }))
    expect(calls).toEqual([])
  })
})

describe('a release that turns out not to be there', () => {
  it('is found out once, taken out again, and no longer called cached', async () => {
    statusAfterSelect = 'downloading'
    const imdbId = `tt${Date.now()}5`
    const search = { title: `Film ${imdbId}`, imdbId, mediaType: 'movie' as const }
    expect((await searchMediaReleases(search)).map((r) => r.cached)).toEqual([true, true])

    const results = await crowd(50, () => preparePlayback({ hash: HASH, instantOnly: true }))
    expect(results.every((r) => r.status === 'not-cached')).toBe(true)
    expect(await preparePlayback({ hash: HASH, instantOnly: true })).toEqual({ status: 'not-cached' })
    expect([count('POST /torrents/addMagnet'), count('DELETE /torrents/delete')]).toEqual([1, 1])
    expect(account.size).toBe(0)

    const now = await searchMediaReleases(search)
    expect(now.find((r) => r.info_hash === HASH.toUpperCase())?.cached).toBe(false)
    expect(now.find((r) => r.info_hash === OTHER.toUpperCase())?.cached).toBe(true)
    await Promise.all(['rd', 'plain'].map((kind) => cache.debrid.del(`torrentio:${kind}:movie:${imdbId}::`)))
  })

  it('can still be asked for as a download', async () => {
    statusAfterSelect = 'downloading'
    await preparePlayback({ hash: HASH, instantOnly: true })
    expect(await preparePlayback({ hash: HASH })).toMatchObject({ status: 'downloading' })
  })
})

it('a release Real-Debrid refuses to take is asked about once, and left out of the lists', async () => {
  refuseMagnet = { status: 451, code: 35 }
  const imdbId = `tt${Date.now()}6`
  const search = { title: `Film ${imdbId}`, imdbId, mediaType: 'movie' as const }
  expect(await searchMediaReleases(search)).toHaveLength(2)
  for (let i = 0; i < 3; i++) {
    expect(await preparePlayback({ hash: HASH, instantOnly: true }).catch((err: unknown) => err)).toBeInstanceOf(DebridError)
  }
  expect(count('POST /torrents/addMagnet')).toBe(1)
  expect((await searchMediaReleases(search)).map((r) => r.info_hash)).toEqual([OTHER.toUpperCase()])
  await Promise.all(['rd', 'plain'].map((kind) => cache.debrid.del(`torrentio:${kind}:movie:${imdbId}::`)))
})

describe('title pages while films are being started', () => {
  it('leave Real-Debrid to them, but still have what is open already', async () => {
    await preparePlayback({ hash: HASH, instantOnly: true, mediaWaitMs: 0 })
    // One call a minute, and it's spent
    setPaceForTests({ perMinute: 1, burst: 1 })
    await getAccountStatus()
    calls = []
    expect(await preparePlayback({ hash: OTHER, instantOnly: true, ahead: true }).catch((err: unknown) => err)).toBeInstanceOf(LinkNotAhead)
    expect(await preparePlayback({ hash: HASH, instantOnly: true, mediaWaitMs: 0, ahead: true })).toMatchObject({ status: 'ready' })
    expect(calls).toEqual([])
  })
})
