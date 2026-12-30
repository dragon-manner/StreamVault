import { afterAll, afterEach, beforeAll, describe, expect, it, mock } from 'bun:test'
import type { Server } from 'http'
import type { AddressInfo } from 'net'
import * as cache from '../services/cache'

/** Every TMDB address asked for, and what it answers. */
let asked: string[] = []
let answer: () => Promise<Response> = async () => Response.json({})

let real: typeof import('../lib/tmdbFetch')
let server: Server
let base = ''

beforeAll(async () => {
  // The routes don't load without a key, and CI has none. Nothing here reaches TMDB.
  process.env.TMDB_API_KEY ||= 'test-key'
  real = { ...(await import('../lib/tmdbFetch')) }
  mock.module('../lib/tmdbFetch', () => ({
    ...real,
    tmdbFetch: (url: string) => {
      asked.push(new URL(url).pathname)
      return answer()
    },
  }))
  const { default: express } = await import('express')
  const { default: router } = await import('./tmdb')
  const app = express()
  app.use('/tmdb', router)
  server = app.listen(0)
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/tmdb`
})

afterAll(() => {
  server?.close()
  mock.module('../lib/tmdbFetch', () => real)
})

afterEach(() => {
  asked = []
})

/** An id no other run has cached (a local Redis outlives the test). */
const freshId = () => 90_000_000 + Math.floor(Math.random() * 9_000_000)

describe('TMDB lookups at the same time', () => {
  it('share one request for the same title', async () => {
    const id = freshId()
    answer = async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
      return Response.json({ id, title: 'One' })
    }
    const answers = await Promise.all(Array.from({ length: 5 }, () => fetch(`${base}/movie/${id}`).then((r) => r.json())))
    expect(answers).toEqual(Array.from({ length: 5 }, () => ({ id, title: 'One' })))
    expect(asked).toEqual([`/3/movie/${id}`])
  })

  it('ask for each different title', async () => {
    const [a, b] = [freshId(), freshId()]
    answer = async () => Response.json({ ok: true })
    await Promise.all([fetch(`${base}/movie/${a}`), fetch(`${base}/tv/${b}`)])
    expect(asked.sort()).toEqual([`/3/movie/${a}`, `/3/tv/${b}`].sort())
  })

  it('fail together, and the next look asks again', async () => {
    const id = freshId()
    answer = async () => new Response('no', { status: 500, statusText: 'Down' })
    const failed = await Promise.all([fetch(`${base}/movie/${id}`), fetch(`${base}/movie/${id}`)])
    expect(failed.map((r) => r.status)).toEqual([500, 500])
    expect(asked).toHaveLength(1)

    answer = async () => Response.json({ id })
    expect(await (await fetch(`${base}/movie/${id}`)).json()).toEqual({ id })
    expect(asked).toHaveLength(2)
  })
})

describe('A title TMDB was too busy to give', () => {
  it("isn't answered as an empty one, nor kept by the browser", async () => {
    const id = freshId()
    // What fetchTMDB hands back after its last refusal
    await cache.tmdb.set(cache.generateCacheKey('tmdb', `/movie/${id}`), { results: [], total_pages: 0 }, 60)
    const res = await fetch(`${base}/movie/${id}`)
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})
