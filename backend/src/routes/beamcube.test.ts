import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import type { Server } from 'http'
import type { AddressInfo } from 'net'
import * as cache from '../services/cache'
import { BEAMCUBE_ORIGIN, resetBeamcubeForTests } from '../lib/beamcube'

const realFetch = globalThis.fetch

describe('beamcube routes', () => {
  let server: Server
  let base = ''

  beforeAll(async () => {
    const { default: express } = await import('express')
    const { default: beamcubeRouter } = await import('./beamcube')
    const app = express()
    app.use(express.json())
    app.use('/beamcube', beamcubeRouter)
    server = app.listen(0)
    await new Promise<void>((resolve) => server.once('listening', () => resolve()))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(() => {
    server?.close()
  })

  beforeEach(async () => {
    resetBeamcubeForTests()
    await cache.beamcube.flush()
  })

  afterEach(async () => {
    globalThis.fetch = realFetch
    resetBeamcubeForTests()
    await cache.beamcube.flush()
  })

  it('rejects invalid GET /beamcube/check parameters with 400', async () => {
    const res = await realFetch(`${base}/beamcube/check?type=movie&id=../../etc`)
    expect(res.status).toBe(400)
  })

  it('returns normalized availability and embedUrl with caching headers', async () => {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith(base)) return realFetch(input, init)
      expect(url).toBe(`${BEAMCUBE_ORIGIN}/embed/movie/550.json`)
      return new Response(
        JSON.stringify({ available: true, type: 'movie', title: 'Fight Club', year: 1999, tmdb: 550, imdb: 'tt0137523', quality: '4K' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }) as unknown as typeof fetch

    const res = await realFetch(`${base}/beamcube/check?type=movie&id=550&autoplay=1&color=2563EB`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('max-age=300')
    expect(await res.json()).toMatchObject({
      available: true,
      title: 'Fight Club',
      quality: '4K',
      embedUrl: `${BEAMCUBE_ORIGIN}/embed/movie/550?autoplay=1&color=2563eb`,
    })
  })

  it('validates POST /beamcube/check-batch and preserves per-item errors', async () => {
    const bad = await realFetch(`${base}/beamcube/check-batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [] }),
    })
    expect(bad.status).toBe(400)

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith(base)) return realFetch(input, init)
      return new Response(
        JSON.stringify({ available: true, type: 'tv', title: 'Breaking Bad', season: 1, episode: 1, quality: '4K' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }) as unknown as typeof fetch

    const res = await realFetch(`${base}/beamcube/check-batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [{ type: 'tv', id: '1396', season: 1, episode: 1 }, { type: 'bad', id: '1' }] }),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { results: Array<{ available: boolean; title?: string; error?: string }> }
    expect(body.results).toHaveLength(2)
    expect(body.results[0]).toMatchObject({ available: true, title: 'Breaking Bad' })
    expect(body.results[1].available).toBe(false)
    expect(body.results[1].error).toBeDefined()
  })
})
