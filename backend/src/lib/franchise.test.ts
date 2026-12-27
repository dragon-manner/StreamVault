import { describe, expect, it } from 'bun:test'
import { FRANCHISES, type Franchise } from '../data/franchises'
import { buildFranchise, seriesMinutes, toFranchiseTitle } from './franchise'

const FRANCHISE: Franchise = { slug: 'x', name: 'X', tagline: '', backdrop: '/b.jpg', collections: [1], movies: [20, 30], tv: [40] }
const film = (id: number, release_date: string, runtime = 100) => ({ id, title: `Film ${id}`, poster_path: '/p.jpg', release_date, runtime })
const TMDB: Record<string, unknown> = {
  '/collection/1': { parts: [{ id: 10 }, { id: 20 }] },
  '/movie/10': film(10, '2001-01-01'),
  '/movie/20': film(20, '1999-01-01'),
  '/movie/30': film(30, '2030-01-01'),
  '/tv/40': { id: 40, name: 'Show', poster_path: '/p.jpg', first_air_date: '2000-05-05', number_of_seasons: 2, number_of_episodes: 10, episode_run_time: [30] },
}
const build = (answers = TMDB) => buildFranchise(FRANCHISE, async (e) => answers[e] ?? Promise.reject(new Error('down')), '2026-12-27')

describe('buildFranchise', () => {
  it('lists collections, films and series once each, in the order they came out', async () => {
    const page = await build()
    expect(page.titles.map((t) => t.id)).toEqual([20, 40, 10, 30])
    expect(page.partial).toBe(false)
  })

  it('counts only what is out', async () => {
    expect((await build()).minutes).toBe(100 + 100 + 300)
  })

  it('goes on without a title that can’t be fetched, and says so', async () => {
    const page = await build({ ...TMDB, '/movie/10': { results: [] } })
    expect(page.titles.map((t) => t.id)).toEqual([20, 40, 30])
    expect(page.partial).toBe(true)
  })
})

describe('titles', () => {
  it('leaves out one with no poster', () => {
    expect(toFranchiseTitle('movie', { ...film(1, '2000-01-01'), poster_path: null })).toBeNull()
  })
  it('takes the last episode’s length when the series gives none', () => {
    expect(seriesMinutes({ number_of_episodes: 8, episode_run_time: [], last_episode_to_air: { runtime: 60 } })).toBe(480)
  })
})

it('every franchise has its own address, a picture and something to show', () => {
  expect(new Set(FRANCHISES.map((f) => f.slug)).size).toBe(FRANCHISES.length)
  for (const f of FRANCHISES) {
    expect(f.slug).toMatch(/^[a-z0-9-]+$/)
    expect(f.backdrop).toMatch(/^\/\w+\.jpg$/)
    expect(f.collections.length + f.movies.length + f.tv.length).toBeGreaterThan(0)
  }
})
