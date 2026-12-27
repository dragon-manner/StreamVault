import { describe, expect, test } from 'bun:test'
import { placeToResume, upNext, type WatchedItem, type WatchingTitle } from './watching'

const left = (season: number, episode: number): WatchedItem => ({ tmdbId: 1, mediaType: 'tv', season, episode, progress: 0.99 })
const show = (over: Partial<WatchingTitle> = {}): WatchingTitle => ({
  id: 1,
  name: 'Show',
  backdrop_path: null,
  poster_path: null,
  seasons: [
    { season_number: 1, episode_count: 3 },
    { season_number: 2, episode_count: 5 },
  ] as WatchingTitle['seasons'],
  last_episode_to_air: { season_number: 2, episode_number: 2 },
  ...over,
})

describe('after a finished episode', () => {
  test('comes the next one, over the end of a season too', () => {
    expect(upNext(left(1, 1), show())).toMatchObject({ season: 1, episode: 2, progress: 0 })
    expect(upNext(left(1, 3), show())).toMatchObject({ season: 2, episode: 1, progress: 0 })
  })

  test('but not one that has not aired, nor one past the end', () => {
    expect(upNext(left(2, 2), show())).toBeNull()
    expect(upNext(left(2, 5), show({ last_episode_to_air: { season_number: 2, episode_number: 5 } }))).toBeNull()
  })

  test('a film has no next', () => {
    expect(upNext({ tmdbId: 2, mediaType: 'movie', progress: 0.99 }, show())).toBeNull()
  })
})

describe('where a player that can be told starts', () => {
  const film = (over: Partial<WatchedItem>): WatchedItem => ({ tmdbId: 2, mediaType: 'movie', progress: 0.42, server: 'vidfast_pro', ...over })

  test('is where it was left', () => {
    expect(placeToResume(film({}))).toBe(0.42)
    expect(placeToResume(undefined)).toBe(0)
    expect(placeToResume(film({ progress: 0.97 }))).toBe(0)
  })

  test('is the top for another episode', () => {
    const episode: WatchedItem = { ...left(2, 3), progress: 0.42 }
    expect(placeToResume(episode, { season: 2, episode: 3 })).toBe(0.42)
    expect(placeToResume(episode, { season: 2, episode: 4 })).toBe(0)
    expect(placeToResume(episode, { season: 1, episode: 3 })).toBe(0)
  })

  test('isn’t halfway because an older version guessed so', () => {
    expect(placeToResume(film({ progress: 0.5 }))).toBe(0)
    expect(placeToResume(film({ progress: 0.5, server: undefined }))).toBe(0)
    expect(placeToResume(film({ progress: 0.1, server: 'debrid' }))).toBe(0)
    expect(placeToResume(film({ progress: 0.5, server: 'beamcube' }))).toBe(0.5)
    expect(placeToResume(film({ progress: 0.5, server: 'debrid' }))).toBe(0.5)
  })
})
