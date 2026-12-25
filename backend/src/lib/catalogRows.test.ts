import { describe, expect, it } from 'bun:test'
import { answerRows, MAX_ROWS, parseRowPath, rowPaths, type ListRequest } from './catalogRows'

describe('several rows in one request', () => {
  it('reads a list from its path, filters included', () => {
    expect(parseRowPath('/discover/movie?with_genres=28&vote_count.gte=300')).toEqual({ list: 'discover', mediaType: 'movie', query: { with_genres: '28', 'vote_count.gte': '300' } })
    expect(parseRowPath('/trending/tv')).toEqual({ list: 'trending', mediaType: 'tv', query: {} })
    expect(parseRowPath('/top10/IN/tv')).toEqual({ list: 'top10', country: 'IN', category: 'tv' })
  })

  it('answers nothing but catalogue lists', () => {
    for (const path of ['/movie/550', '/admin/users', '/../admin', 'https://example.com/discover/movie', '/discover/movie/1', '', `/discover/movie?x=${'a'.repeat(700)}`]) expect(parseRowPath(path)).toBeNull()
  })

  it('takes up to MAX_ROWS of them', () => {
    expect(rowPaths('/trending/tv')).toEqual(['/trending/tv'])
    expect(rowPaths(Array(MAX_ROWS).fill('/trending/tv'))).toHaveLength(MAX_ROWS)
    expect(rowPaths(Array(MAX_ROWS + 1).fill('/trending/tv'))).toBeNull()
    expect(rowPaths(undefined)).toBeNull()
    expect(rowPaths([{ a: 1 }])).toBeNull()
  })

  it('keeps the order, and one failing list fails alone and uncached', async () => {
    const answer = async (r: ListRequest) => {
      if (r.list === 'top10') throw new Error('down')
      return { status: 200, body: { results: [{ id: r.mediaType }] } }
    }
    const { rows, cache } = await answerRows(['/discover/tv', '/top10/IN/tv', '/secret', '/trending/movie'], answer)
    expect(rows.map((r) => r.status)).toEqual([200, 500, 400, 200])
    expect(rows[3].body).toEqual({ results: [{ id: 'movie' }] })
    expect(cache).toBe('no-store')
  })

  it('keeps full lists for an hour and an empty one for a minute', async () => {
    const full = async () => ({ status: 200, body: { results: [1] } })
    const empty = async () => ({ status: 200, body: { results: [] } })
    expect((await answerRows(['/trending/tv'], full)).cache).toContain('max-age=3600')
    expect((await answerRows(['/trending/tv'], empty)).cache).toBe('public, max-age=60')
  })
})
