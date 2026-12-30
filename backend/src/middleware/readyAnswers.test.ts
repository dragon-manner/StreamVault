/** Public answers made once for everybody: in front of a small Express app. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import compression from 'compression'
import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { forgetReadyAnswers, keptFor, readyAnswers } from './readyAnswers'

let server: Server
let base: string
/** How many times each answer was made. */
const made = new Map<string, number>()
const FILM = { id: 1, title: 'Casino Royale', overview: 'Le Chiffre '.repeat(500) }

beforeAll(async () => {
  const app = express()
  app.use(compression())
  app.use('/api', readyAnswers)
  app.get('/api/:what', async (req, res) => {
    const { what } = req.params
    made.set(what, (made.get(what) ?? 0) + 1)
    await new Promise((resolve) => setTimeout(resolve, 15))
    if (what === 'film') return res.set('Cache-Control', 'public, max-age=3600').json(FILM)
    if (what === 'private') return res.set('Cache-Control', 'private, max-age=3600').json(FILM)
    if (what === 'failed') return res.set('Cache-Control', 'public, max-age=3600').status(502).json({ error: 'no' })
    if (what === 'first-fails') {
      if (made.get(what) === 1) return res.status(500).json({ error: 'no' })
      return res.set('Cache-Control', 'public, max-age=3600').json(FILM)
    }
    return res.json(FILM)
  })
  await new Promise<void>((resolve) => (server = app.listen(0, '127.0.0.1', () => resolve())))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`
})
afterAll(() => void server.close())
beforeEach(() => {
  made.clear()
  forgetReadyAnswers()
})

describe('a public answer', () => {
  it('is made once, however many ask at the same time', async () => {
    const answers = await Promise.all(Array.from({ length: 100 }, () => fetch(`${base}/film`).then((r) => r.json())))
    expect(answers.every((a) => JSON.stringify(a) === JSON.stringify(FILM))).toBe(true)
    expect(await (await fetch(`${base}/film`)).json()).toEqual(FILM)
    expect(made.get('film')).toBe(1)
  })

  it('reads the same whatever compression the client takes', async () => {
    for (const encoding of ['br', 'gzip', 'identity']) {
      const res = await fetch(`${base}/film`, { headers: { 'Accept-Encoding': encoding } })
      expect(res.headers.get('content-encoding')).toBe(encoding === 'identity' ? null : encoding)
      expect(res.headers.get('cache-control')).toBe('public, max-age=3600')
      expect(res.headers.get('vary')).toContain('Accept-Encoding')
      expect(await res.json()).toEqual(FILM)
    }
    expect(made.get('film')).toBe(1)
  })

  it('is not sent again to a browser that has it', async () => {
    const etag = (await fetch(`${base}/film`)).headers.get('etag') ?? ''
    expect((await fetch(`${base}/film`, { headers: { 'If-None-Match': etag } })).status).toBe(304)
  })

  it('is one per address: another query is another answer', async () => {
    await fetch(`${base}/film?page=1`)
    await fetch(`${base}/film?page=2`)
    expect(made.get('film')).toBe(2)
  })
})

describe('what is made afresh every time', () => {
  it('anything not public, and anything that failed', async () => {
    for (const what of ['private', 'failed', 'unmarked']) {
      await fetch(`${base}/${what}`)
      const res = await fetch(`${base}/${what}`)
      expect(made.get(what)).toBe(2)
      expect(res.status).toBe(what === 'failed' ? 502 : 200)
    }
  })

  it('and a failure is not passed on to those who waited for it', async () => {
    const statuses = await Promise.all([1, 2, 3].map(() => fetch(`${base}/first-fails`).then((r) => r.status)))
    expect(statuses.sort()).toEqual([200, 200, 500])
  })
})

it('goes by the Cache-Control, half an hour at most, and briefly for an empty list', () => {
  expect(keptFor('public, max-age=60')).toBe(60)
  expect(keptFor('public, max-age=7200, stale-while-revalidate=43200')).toBe(1800)
  expect(keptFor('private, max-age=60')).toBe(0)
  expect(keptFor('no-store')).toBe(0)
  expect(keptFor(undefined)).toBe(0)
  expect(keptFor('public, max-age=3600', '{"results":[],"total_pages":0}')).toBe(20)
  expect(keptFor('public, max-age=3600', '[]')).toBe(20)
  expect(keptFor('public, max-age=3600', '{"id":5,"results":[{"id":1}]}')).toBe(1800)
})
