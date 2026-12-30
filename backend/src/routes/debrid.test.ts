import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import type { Server } from 'http'
import type { AddressInfo } from 'net'

// admin/auth and the Supabase client (via the Premium gate's access lookup)
// refuse to load without config; set it before the router is imported.
process.env.ADMIN_TOTP_SECRET ||= 'test-totp-secret'
process.env.ADMIN_JWT_SECRET ||= 'test-jwt-secret'
process.env.SUPABASE_URL ||= 'http://supabase.invalid'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-key'

/**
 * Premium (Real-Debrid) plays for the admin and accounts the admin approved
 * (see lib/userAccess). These go through a real HTTP server so the test fails
 * if any /debrid route is ever mounted ahead of the gate.
 */
describe('debrid routes refuse guests and bad tokens', () => {
  let server: Server
  let base = ''

  beforeAll(async () => {
    const { default: express } = await import('express')
    const { default: debridRouter } = await import('./debrid')
    const app = express()
    app.use(express.json())
    app.use('/debrid', debridRouter)
    server = app.listen(0)
    await new Promise<void>((resolve) => server.once('listening', () => resolve()))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(() => {
    server?.close()
  })

  const routes: Array<[method: string, path: string]> = [
    ['GET', '/debrid/status'],
    ['GET', '/debrid/media-search?title=Inception&imdb=tt1375666'],
    ['POST', '/debrid/play'],
    ['GET', '/debrid/play/ABCDEFGH12345'],
    ['GET', '/debrid/media/ABCDEFGHIJKLM128'],
    ['GET', '/debrid/subtitles?imdb=tt1375666&type=movie'],
    ['GET', '/debrid/subtitles/file/12345'],
    ['DELETE', '/debrid/torrents/ABCDEFGH12345'],
  ]

  for (const [method, path] of routes) {
    it(`${method} ${path.split('?')[0]} refuses a guest`, async () => {
      const res = await fetch(base + path, { method })
      expect(res.status).toBe(401)
    })

    it(`${method} ${path.split('?')[0]} refuses a token that isn't an admin's`, async () => {
      const res = await fetch(base + path, {
        method,
        headers: { Authorization: 'Bearer not-an-admin-token' },
      })
      expect(res.status).toBe(401)
    })
  }

  it('no longer advertises a free promotion', async () => {
    const res = await fetch(`${base}/debrid/promo`)
    expect(res.status).toBe(401)
  })
})

describe('playing, for a crowd behind one address', () => {
  const OPEN = 'ab'.repeat(20)
  const realFetch = globalThis.fetch
  const savedKey = process.env.DEBRID_API_KEY
  let server: Server
  let base = ''
  let token = ''
  let linksRefused = false
  let debrid: typeof import('../lib/debrid')

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const play = (hash: string) =>
    realFetch(`${base}/debrid/play`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ hash, instantOnly: true, mediaWait: 0 }),
    })

  beforeAll(async () => {
    process.env.DEBRID_API_KEY = 'test-key'
    const { default: express } = await import('express')
    const { default: debridRouter } = await import('./debrid')
    debrid = await import('../lib/debrid')
    token = (await import('../admin/auth')).generateAdminToken()
    debrid.resetTorrentLookupForTests({ probeEveryMs: 5, perMinute: 600_000, burst: 1000 }, { perMinute: 600_000, burst: 1000 })
    debrid.setThrottleBackoffForTests([0, 0, 0])
    globalThis.fetch = (async (input: string | URL | Request) => {
      const path = new URL(input instanceof Request ? input.url : String(input)).pathname.replace('/rest/1.0', '')
      if (path === '/torrents') return json([{ id: 'T1', hash: OPEN, status: 'downloaded' }])
      if (path === '/downloads') return json([])
      if (path === '/torrents/info/T1') {
        return json({ id: 'T1', hash: OPEN, status: 'downloaded', files: [{ id: 1, path: '/Film.mkv', bytes: 2e9, selected: 1 }], links: ['https://real-debrid.com/d/ABCDEFGHIJKLM'] })
      }
      if (path === '/unrestrict/link') {
        if (linksRefused) return json({ error: 'fair_usage_limit', error_code: 36 }, 447)
        return json({ id: 'ABCDEFGHIJKLM128', filename: 'Film.mkv', filesize: 2e9, mimeType: 'video/x-matroska', download: 'https://x.download.real-debrid.com/d/ABCDEFGHIJKLM/Film.mkv', streamable: 1 })
      }
      if (path === '/torrents/addMagnet') return json({ error: 'infringing_file', error_code: 35 }, 451)
      return json({})
    }) as typeof fetch
    const app = express()
    app.use(express.json())
    app.use('/debrid', debridRouter)
    server = app.listen(0)
    await new Promise<void>((resolve) => server.once('listening', () => resolve()))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(() => {
    server?.close()
    globalThis.fetch = realFetch
    if (savedKey === undefined) delete process.env.DEBRID_API_KEY
    else process.env.DEBRID_API_KEY = savedKey
    debrid.setThrottleBackoffForTests([1000, 2500, 4500])
    debrid.resetTorrentLookupForTests()
  })

  it('"busy" has a code of its own, at which every released player goes on to the next release', async () => {
    linksRefused = true
    debrid.setPlayPatienceForTests(60)
    try {
      const res = await play(OPEN)
      expect([res.status, await res.json()]).toMatchObject([503, { code: 'debrid_busy', busy: true }])
    } finally {
      linksRefused = false
      debrid.setPlayPatienceForTests()
    }
  })

  it('a film somebody has started counts against nobody, others do', async () => {
    expect((await play(OPEN)).status).toBe(200)
    const crowd = await Promise.all(Array.from({ length: 300 }, () => play(OPEN).then((r) => r.status)))
    expect(crowd.every((status) => status === 200)).toBe(true)

    const others = await Promise.all(Array.from({ length: 120 }, (_, i) => play(String(i).padStart(40, '0')).then((r) => r.status)))
    // One of the hundred went on the first play of the other film, above
    expect(others.filter((status) => status === 429)).toHaveLength(21)
    expect((await play(OPEN)).status).toBe(200)
  })
})
