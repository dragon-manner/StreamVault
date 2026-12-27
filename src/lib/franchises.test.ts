import { describe, expect, test } from 'bun:test'
import { byEra, franchiseFacts, franchiseOf, type FranchiseSummary, type FranchiseTitle } from './franchises'

const film = (id: number, year?: number) => ({ id, media_type: 'movie', title: `Film ${id}`, release_date: year ? `${year}-05-01` : undefined }) as FranchiseTitle
const series = (id: number, year: number) => ({ id, media_type: 'tv', name: `Show ${id}`, first_air_date: `${year}-05-01` }) as FranchiseTitle
const world = (over: Partial<FranchiseSummary>): FranchiseSummary => ({ slug: 'w', name: 'W', tagline: '', backdrop: '', collections: [], movies: [], tv: [], ...over })

describe('franchises', () => {
  test('a decade with a row of its own keeps it; thin ones share a heading', () => {
    const early = [film(1, 1966), film(2, 1989), film(3, 1992)]
    const busy = Array.from({ length: 6 }, (_, i) => film(10 + i, 2001 + i))
    const eras = byEra([...early, ...busy, film(30, 2012), film(31)])
    expect(eras.map((e) => [e.label, e.titles.length])).toEqual([
      ['1960s – 2000s', 9],
      ['2010s', 1],
      ['Coming up', 1],
    ])
    expect(byEra([])).toEqual([])
  })

  test('the facts under the name count what there is', () => {
    expect(franchiseFacts({ titles: [film(1, 1966), series(2, 1992), film(3, 2022)], minutes: 610 })).toEqual(['2 films', '1 series', '1966–2022', '10 hours'])
    expect(franchiseFacts({ titles: [film(1, 1966)], minutes: 0 })).toEqual(['1 film', '1966'])
  })

  test('a title belongs by its collection or its id, films and series apart', () => {
    const all = [world({ slug: 'a', collections: [9], tv: [5] }), world({ slug: 'b', movies: [5] })]
    const collection = { id: 9, name: '', poster_path: null, backdrop_path: null }
    expect(franchiseOf(all, { id: 1, belongs_to_collection: collection }, 'movie')?.slug).toBe('a')
    expect(franchiseOf(all, { id: 5 }, 'movie')?.slug).toBe('b')
    expect(franchiseOf(all, { id: 5 }, 'tv')?.slug).toBe('a')
    expect(franchiseOf(all, { id: 7 }, 'movie')).toBeNull()
  })
})
