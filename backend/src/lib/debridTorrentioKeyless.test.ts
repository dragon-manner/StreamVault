/**
 * Torrentio asked with the Real-Debrid key leaves releases out, and for some
 * titles all of them (2026-12-10: Koffee with Karan, Panchayat, Laapataa
 * Ladies). The keyless answer fills the gap. Also: a single-file apibay upload
 * named like a season is one episode, not a pack.
 */
import { describe, it, expect, afterEach } from 'bun:test'
import { mergeTorrentioCandidates, searchMediaReleases } from './debrid'
import type { TorrentioTorrentCandidate } from './torrentio'

const realFetch = globalThis.fetch
const realKey = process.env.DEBRID_API_KEY

/** Unique per run: the index lookups are cached (in Redis, when one is running). */
const RUN = Date.now().toString(36)

const hash = (n: number) => n.toString(16).padStart(40, 'b').toUpperCase()

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

interface Stream {
  name: string
  title: string
  infoHash: string
  fileIdx: number
}

const stream = (release: string, n: number, cached = false): Stream => ({
  name: cached ? '[RD+] Torrentio\n1080p' : 'Torrentio\n1080p',
  title: `${release}\n👤 5 💾 1.65 GB`,
  infoHash: hash(n).toLowerCase(),
  fileIdx: 0,
})

/** Torrentio's keyed and keyless answers, and apibay's rows, each after the given delay. */
function serve(opts: {
  keyed: Stream[]
  keyless: Stream[]
  keyedMs?: number
  keylessMs?: number
  apibay?: Array<{ name: string; n: number; files: number }>
}) {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input)
    if (url.includes('apibay')) {
      return json(
        (opts.apibay ?? []).map((r) => ({
          id: String(r.n),
          name: r.name,
          info_hash: hash(r.n),
          leechers: '0',
          seeders: '3',
          num_files: String(r.files),
          size: String(2 * 1024 ** 3),
          username: 'u',
          added: '0',
          status: 'member',
          category: '208',
          imdb: '',
        }))
      )
    }
    if (url.includes('/stream/')) {
      const keyed = url.includes('realdebrid=')
      await new Promise((resolve) => setTimeout(resolve, (keyed ? opts.keyedMs : opts.keylessMs) ?? 50))
      return json({ streams: keyed ? opts.keyed : opts.keyless })
    }
    return new Response('not found', { status: 404 })
  }) as typeof fetch
}

const candidate = (n: number, cached: boolean): TorrentioTorrentCandidate => ({
  infoHash: hash(n),
  name: `Show.S01.1080p-${n}`,
  size: 1,
  seeders: 1,
  cached,
  languages: [],
})

describe('mergeTorrentioCandidates', () => {
  it('keeps the keyed row (with its cache tag) and adds what only the keyless answer has', () => {
    const merged = mergeTorrentioCandidates([candidate(1, true)], [candidate(1, false), candidate(2, false)])
    expect(merged.map((c) => [c.infoHash, c.cached])).toEqual([
      [hash(1), true],
      [hash(2), false],
    ])
  })
})

describe('Premium release search: Torrentio with and without the Real-Debrid key', () => {
  afterEach(() => {
    globalThis.fetch = realFetch
    if (realKey === undefined) delete process.env.DEBRID_API_KEY
    else process.env.DEBRID_API_KEY = realKey
  })

  it('finds a series the keyed answer has nothing for (Koffee with Karan S08)', async () => {
    process.env.DEBRID_API_KEY = 'test-key'
    const show = `Koffee${RUN}`
    serve({ keyed: [], keyless: [stream(`${show}.S08.1080p.HS.WEB-DL.AAC2.0.H.264-DTR`, 1)] })
    const rows = await searchMediaReleases({ title: show, imdbId: `tt71${RUN}`, mediaType: 'tv', season: 8, episode: 1 })
    expect(rows.map((r) => [r.name, r.cached])).toEqual([[`${show}.S08.1080p.HS.WEB-DL.AAC2.0.H.264-DTR`, false]])
  }, 15_000)

  it('keeps the cache tag of a release both answers list, and adds the keyless-only ones', async () => {
    process.env.DEBRID_API_KEY = 'test-key'
    const film = `Ladies${RUN}`
    serve({
      keyed: [stream(`${film}.2023.1080p.WEB-DL-A`, 2, true)],
      keyless: [stream(`${film}.2023.1080p.WEB-DL-A`, 2), stream(`${film}.2023.2160p.WEB-DL-B`, 3)],
      keylessMs: 20,
    })
    const rows = await searchMediaReleases({ title: film, imdbId: `tt72${RUN}`, mediaType: 'movie' })
    expect(rows.map((r) => [r.info_hash, r.cached]).sort()).toEqual([
      [hash(2), true],
      [hash(3), false],
    ])
  }, 15_000)

  it("doesn't hold a cached start up for a slow keyless answer", async () => {
    process.env.DEBRID_API_KEY = 'test-key'
    const film = `Fastcached${RUN}`
    serve({ keyed: [stream(`${film}.2020.1080p-A`, 4, true)], keyless: [stream(`${film}.2020.720p-B`, 5)], keyedMs: 50, keylessMs: 3_000 })
    const started = Date.now()
    const rows = await searchMediaReleases({ title: film, imdbId: `tt73${RUN}`, mediaType: 'movie' })
    expect(rows.some((r) => r.info_hash === hash(4) && r.cached)).toBe(true)
    // apibay answers empty at once; the keyless rows are given 250 ms past the keyed answer, not 3 s
    expect(Date.now() - started).toBeLessThan(1_500)
  }, 15_000)

  it('takes the keyless rows when the keyed answer never comes', async () => {
    process.env.DEBRID_API_KEY = 'test-key'
    const film = `Hungkeyed${RUN}`
    serve({ keyed: [stream(`${film}.2020.1080p-A`, 6, true)], keyless: [stream(`${film}.2020.1080p-B`, 7)], keyedMs: 8_000 })
    const started = Date.now()
    const rows = await searchMediaReleases({ title: film, imdbId: `tt74${RUN}`, mediaType: 'movie' })
    expect(rows.map((r) => r.info_hash)).toEqual([hash(7)])
    expect(Date.now() - started).toBeLessThan(6_000)
  }, 15_000)
})

describe('Premium release search: apibay uploads named like a season', () => {
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('takes a many-file season pack, not one episode named "Season 4 - <guests>"', async () => {
    const show = `Kwk${RUN}`
    serve({
      keyed: [],
      keyless: [],
      apibay: [
        { name: `${show} - Season 4 - Deepika Padukone and Priyanka Chopra`, n: 8, files: 1 },
        { name: `${show} - Season 4 - All Episodes - 480p`, n: 9, files: 20 },
        { name: `${show} S04E02 720p WEB`, n: 10, files: 1 },
      ],
    })
    const rows = await searchMediaReleases({ title: show, imdbId: `tt75${RUN}`, mediaType: 'tv', season: 4, episode: 2, debridTags: false })
    expect(rows.map((r) => r.info_hash).sort()).toEqual([hash(9), hash(10)])
  }, 15_000)
})
