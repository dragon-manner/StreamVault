import { describe, expect, test } from 'bun:test'
import { CatalogUnavailable, createCatalogFetch, listPath, loadRow } from './catalogRequests'

const API = 'https://api.test'
const url = (path: string) => `${API}/tmdb${path}`

/** A backend that answers each list with its own path, and notes what it was asked. */
function backend({ rows = true, status = 200 } = {}) {
  const asked: string[] = []
  const fetch = (async (input: string) => {
    asked.push(input)
    if (status !== 200) return new Response('{}', { status })
    const u = new URL(input)
    if (u.pathname !== '/tmdb/rows') return Response.json({ results: [u.pathname + u.search] })
    if (!rows) return new Response('{}', { status: 404 })
    return Response.json({ rows: u.searchParams.getAll('r').map((p) => ({ status: 200, body: { results: [`/tmdb${p}`] } })) })
  }) as unknown as typeof window.fetch
  return { asked, fetch: createCatalogFetch(fetch, API, 1) }
}
const list = async (f: typeof window.fetch, path: string) => {
  const res = await f(url(path))
  return res.ok ? ((await res.json()) as { results: string[] }).results : []
}

describe('the lists a screen asks for', () => {
  test('only catalogue lists are gathered', () => {
    expect(listPath(url('/trending/tv'), API)).toBe('/trending/tv')
    expect(listPath(url('/discover/movie?page=1'), `${API}/`)).toBe('/discover/movie?page=1')
    for (const other of [url('/movie/550'), url('/search/hybrid?query=x'), `${API}/favorites`, 'https://elsewhere.test/tmdb/trending/tv']) expect(listPath(other, API)).toBeNull()
  })
  test('go together, eight at a time, and each gets its own answer', async () => {
    const { asked, fetch } = backend()
    const paths = Array.from({ length: 10 }, (_, i) => `/discover/movie?with_genres=${i}&vote_count.gte=30`)
    const answers = await Promise.all(paths.map((p) => list(fetch, p)))
    expect(answers).toEqual(paths.map((p) => [`/tmdb${p}`]))
    expect(asked).toHaveLength(2)
  })
  test('the same list twice is asked for once', async () => {
    const { asked, fetch } = backend()
    const [a, b] = await Promise.all([list(fetch, '/trending/tv'), list(fetch, '/trending/tv')])
    expect(a).toEqual(b)
    expect(asked).toHaveLength(1)
  })
  test('a backend without /tmdb/rows is asked one by one from then on', async () => {
    const { asked, fetch } = backend({ rows: false })
    expect(await Promise.all([list(fetch, '/trending/tv'), list(fetch, '/trending/movie')])).toEqual([['/tmdb/trending/tv'], ['/tmdb/trending/movie']])
    await Promise.all([list(fetch, '/trending/tv'), list(fetch, '/trending/movie')])
    expect(asked.filter((u) => u.includes('/rows'))).toHaveLength(1)
  })
})

describe('a row that got no answer', () => {
  test('is an error, not an empty row', async () => {
    const { fetch } = backend({ status: 429 })
    await expect(loadRow(() => list(fetch, '/trending/tv'))).rejects.toBeInstanceOf(CatalogUnavailable)
  })
  test('while one that is really empty is just empty', async () => {
    await new Promise((r) => setTimeout(r, 5))
    expect(await loadRow(async () => [])).toEqual([])
  })
})
