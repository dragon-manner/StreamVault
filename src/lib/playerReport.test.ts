import { describe, expect, test } from 'bun:test'
import { BEAMCUBE_ORIGIN, isPlaybackStartedMessage, readBeamcubeEvent, readPlayerPosition, sendBeamcubeCommand } from './playerReport'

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

describe('beamcube player messages and commands', () => {
  test('parses valid beamcube events and rejects unknown ones', () => {
    expect(readBeamcubeEvent({ player: 'beamcube', event: 'ready' })).toEqual({ event: 'ready' })
    expect(readBeamcubeEvent({ player: 'beamcube', event: 'time', time: 42, duration: 3600, season: 1, episode: 2 })).toEqual({
      event: 'time',
      time: 42,
      duration: 3600,
      season: 1,
      episode: 2,
    })
    expect(readBeamcubeEvent({ player: 'beamcube', event: 'error' })).toEqual({ event: 'error' })
    expect(readBeamcubeEvent({ player: 'other', event: 'play' })).toBeNull()
    expect(readBeamcubeEvent({ player: 'beamcube', event: 'unknown' })).toBeNull()
  })

  test('detects started events without treating ready, error or episode as playback start', () => {
    // Sent for an episode Beamcube doesn't have as well
    expect(isPlaybackStartedMessage({ player: 'beamcube', event: 'ready', time: 0, duration: 0 })).toBe(false)
    expect(isPlaybackStartedMessage({ player: 'beamcube', event: 'play' })).toBe(true)
    expect(isPlaybackStartedMessage({ player: 'beamcube', event: 'error' })).toBe(false)
    expect(isPlaybackStartedMessage({ player: 'beamcube', event: 'episode', season: 1, episode: 2 })).toBe(false)
    expect(isPlaybackStartedMessage({ type: 'PLAYER_EVENT' })).toBe(true)
  })

  test('reads playback position from beamcube events matching the current episode', () => {
    expect(readPlayerPosition({ player: 'beamcube', event: 'time', time: 90, duration: 7200 }, film)).toEqual({ position: 90, duration: 7200 })
    expect(readPlayerPosition({ player: 'beamcube', event: 'pause', season: 2, episode: 3, time: 120, duration: 2800 }, episode)).toEqual({ position: 120, duration: 2800 })
    expect(readPlayerPosition({ player: 'beamcube', event: 'time', season: 2, episode: 4, time: 120, duration: 2800 }, episode)).toBeNull()
    expect(readPlayerPosition({ player: 'beamcube', event: 'ready', time: 0, duration: 7200 }, film)).toBeNull()
  })

  test('posts validated commands strictly to the Beamcube origin', () => {
    const sent: Array<[unknown, string]> = []
    const frame = { contentWindow: { postMessage: (msg: unknown, origin: string) => sent.push([msg, origin]) } } as unknown as HTMLIFrameElement
    sendBeamcubeCommand(frame, { command: 'play' })
    sendBeamcubeCommand(frame, { command: 'seek', time: 90 })
    sendBeamcubeCommand(frame, { command: 'seek', time: -5 })
    sendBeamcubeCommand(frame, { command: 'volume', volume: 1.5 })
    expect(sent).toEqual([
      [{ player: 'beamcube', command: 'play' }, BEAMCUBE_ORIGIN],
      [{ player: 'beamcube', command: 'seek', time: 90 }, BEAMCUBE_ORIGIN],
      [{ player: 'beamcube', command: 'volume', volume: 1 }, BEAMCUBE_ORIGIN],
    ])
  })
})
