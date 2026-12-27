/**
 * Holding a release ready (holdRelease): what a play of it then costs, and
 * that nothing Real-Debrid doesn't have stays in the account. Against a
 * stubbed Real-Debrid.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test'
import { holdRelease, preparePlayback, resetTorrentLookupForTests, searchMediaReleases } from './debrid'

const HASH = 'ef'.repeat(20)
const realFetch = globalThis.fetch
const savedKey = process.env.DEBRID_API_KEY

let calls: string[]
let account: Map<string, { hash: string; selected: boolean }>
/** Whether Real-Debrid has the release, so it's finished the moment its files are selected. */
let has: boolean
let refuseSelect: boolean
let nextId: number

const json = (body: unknown, status = 200) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  process.env.DEBRID_API_KEY = 'test-key'
  resetTorrentLookupForTests()
  calls = []
  account = new Map()
  has = true
  refuseSelect = false
  nextId = 1
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const path = url.pathname.replace('/rest/1.0', '')
    calls.push(`${init?.method ?? 'GET'} ${path}`)
    const id = path.split('/').pop() ?? ''
    if (path === '/torrents') return json([...account].map(([id, t]) => ({ id, hash: t.hash, status: 'downloaded' })))
    if (path === '/torrents/addMagnet') {
      const added = `T${nextId++}`
      account.set(added, { hash: HASH, selected: false })
      return json({ id: added }, 201)
    }
    if (path.startsWith('/torrents/selectFiles/')) {
      if (refuseSelect) return json({ error: 'infringing_file', error_code: 35 }, 451)
      const torrent = account.get(id)
      if (torrent) torrent.selected = true
      return json(null, 204)
    }
    if (path.startsWith('/torrents/delete/')) {
      account.delete(id)
      return json(null, 204)
    }
    if (path.startsWith('/torrents/info/')) {
      const torrent = account.get(id)
      if (!torrent) return json({ error: 'unknown_ressource', error_code: 7 }, 404)
      const status = !torrent.selected ? 'waiting_files_selection' : has ? 'downloaded' : 'downloading'
      return json({
        id, hash: HASH, status, progress: 100,
        files: [{ id: 1, path: '/Film.2026.1080p.mkv', bytes: 2e9, selected: torrent.selected ? 1 : 0 }],
        links: status === 'downloaded' ? [`https://real-debrid.com/d/${id}`] : [],
      })
    }
    if (path === '/unrestrict/link') {
      const link = new URLSearchParams(String(init?.body)).get('link') ?? ''
      if (!account.has(link.split('/').pop() ?? '')) return json({ error: 'unavailable_file', error_code: 24 }, 404)
      return json({ id: 'ABCDEFGHIJKLM128', filename: 'Film.mkv', filesize: 2e9, mimeType: 'video/x-matroska', download: 'https://x.download.real-debrid.com/d/ABCDEFGHIJKLM128/Film.mkv', streamable: 1 })
    }
    if (path.startsWith('/streaming/mediaInfos/')) return json({ duration: 7200, details: { video: {}, audio: {} } })
    if (path.startsWith('/streaming/transcode/')) return json({})
    return json({ error: `unexpected ${path}` }, 500)
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
  if (savedKey === undefined) delete process.env.DEBRID_API_KEY
  else process.env.DEBRID_API_KEY = savedKey
  resetTorrentLookupForTests()
})

/** The calls Play waits for: with the app's `mediaWait: 0`, the media info isn't one of them. */
const waitedFor = () => calls.filter((c) => !c.includes('/streaming/'))

describe('holdRelease', () => {
  it('leaves Play only the link to ask for', async () => {
    expect(await preparePlayback({ hash: HASH, instantOnly: true, mediaWaitMs: 0 })).toMatchObject({ status: 'ready' })
    expect(waitedFor()).toEqual(['GET /torrents', 'POST /torrents/addMagnet', 'GET /torrents/info/T1', 'POST /torrents/selectFiles/T1', 'GET /torrents/info/T1', 'POST /unrestrict/link'])

    resetTorrentLookupForTests()
    account.clear()
    expect(await holdRelease({ hash: HASH, name: 'Film' })).toEqual({ status: 'held', torrentId: 'T2', added: true })
    calls = []
    expect(await preparePlayback({ hash: HASH, instantOnly: true, mediaWaitMs: 0 })).toMatchObject({ status: 'ready', torrentId: 'T2' })
    expect(waitedFor()).toEqual(['POST /unrestrict/link'])
  })

  it('uses the copy already in the account, and says so', async () => {
    account.set('MINE', { hash: HASH, selected: true })
    expect(await holdRelease({ hash: HASH })).toEqual({ status: 'held', torrentId: 'MINE', added: false })
    expect(calls.some((c) => c.includes('addMagnet'))).toBe(false)
  })

  it("takes out again a release Real-Debrid doesn't have, or refuses halfway", async () => {
    has = false
    expect(await holdRelease({ hash: HASH })).toEqual({ status: 'not-cached' })
    expect(account.size).toBe(0)

    refuseSelect = true
    await expect(holdRelease({ hash: HASH })).rejects.toThrow('infringing_file')
    expect(account.size).toBe(0)
  })

  it('notices a held torrent that was deleted since', async () => {
    await holdRelease({ hash: HASH })
    account.clear()
    expect(await holdRelease({ hash: HASH })).toEqual({ status: 'held', torrentId: 'T2', added: true })
  })

  it('still plays when the held torrent was deleted on Real-Debrid since', async () => {
    await holdRelease({ hash: HASH })
    account.clear()
    expect(await preparePlayback({ hash: HASH, instantOnly: true, mediaWaitMs: 0 })).toMatchObject({ status: 'ready', torrentId: 'T2' })
  })
})

describe('searchMediaReleases — renewForS', () => {
  it('asks the indexers again, and what comes back answers the next search', async () => {
    const imdbId = `tt${Date.now()}`
    let asked = 0
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input)
      if (!url.includes('/stream/movie/')) return json([])
      asked++
      return json({ streams: [{ name: '[RD+] Torrentio\n1080p', title: `Film.2026.1080p.x264-V${asked}\n👤 50 💾 2 GB`, infoHash: HASH, fileIdx: 0 }] })
    }) as typeof fetch
    const search = { title: `Film ${imdbId}`, imdbId, mediaType: 'movie' as const }

    await searchMediaReleases(search)
    const first = asked
    await searchMediaReleases(search)
    expect(asked).toBe(first)
    await searchMediaReleases({ ...search, renewForS: 600 })
    expect(asked).toBe(first * 2)
  })
})
