import { describe, expect, test } from 'bun:test'
import { readPlayerPosition } from './playerReport'

const film = { tmdbId: 155 }
const episode = { tmdbId: 1396, season: 2, episode: 3 }

describe('where an embedded player says it is', () => {
  test('its events carry the position', () => {
    expect(readPlayerPosition({ type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 600, duration: 9120 } }, film)).toEqual({ position: 600, duration: 9120 })
  })

  test('an event about another title or episode is ignored', () => {
    const at = { currentTime: 600, duration: 2800 }
    expect(readPlayerPosition({ type: 'PLAYER_EVENT', data: { ...at, tmdbId: 1 } }, film)).toBeNull()
    expect(readPlayerPosition({ type: 'PLAYER_EVENT', data: { ...at, tmdbId: 1396, season: 2, episode: 2 } }, episode)).toBeNull()
    expect(readPlayerPosition({ type: 'PLAYER_EVENT', data: { ...at, tmdbId: '1396', season: '2', episode: '3' } }, episode)).toEqual({ position: 600, duration: 2800 })
  })

  test('its watch history is read for the title and episode on screen', () => {
    const data = {
      155: { id: 155, progress: { watched: 100, duration: 9000 } },
      1396: { id: 1396, progress: { watched: 5, duration: 10 }, show_progress: { s2e3: { progress: { watched: 900, duration: 2820 } } } },
    }
    expect(readPlayerPosition({ type: 'MEDIA_DATA', data }, film)).toEqual({ position: 100, duration: 9000 })
    expect(readPlayerPosition({ type: 'MEDIA_DATA', data }, episode)).toEqual({ position: 900, duration: 2820 })
    expect(readPlayerPosition({ type: 'MEDIA_DATA', data }, { ...episode, episode: 4 })).toBeNull()
  })

  test('nonsense from another site is no position', () => {
    for (const data of [null, 'x', {}, { currentTime: -5, duration: 100 }, { currentTime: 'a', duration: 100 }, { currentTime: 10, duration: 0 }, { currentTime: 500, duration: 100 }]) {
      expect(readPlayerPosition({ type: 'PLAYER_EVENT', data }, film)).toBeNull()
    }
    expect(readPlayerPosition(undefined, film)).toBeNull()
  })
})
