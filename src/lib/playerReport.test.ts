import { describe, expect, test } from 'bun:test'
import { BEAMCUBE_ORIGIN, playbackWatcher, readBeamcubeEvent, readPlayerMessage, readPlayerPosition, sendBeamcubeCommand } from './playerReport'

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

describe('what a player posted', () => {
  test('comes as an object or as JSON, and anything else is nothing', () => {
    expect(readPlayerMessage({ type: 'PLAYER_EVENT' })).toEqual({ type: 'PLAYER_EVENT' })
    expect(readPlayerMessage('{"type":"MEDIA_DATA"}')).toEqual({ type: 'MEDIA_DATA' })
    for (const other of ['{', 'hello', '42', 'null', null, undefined, 7]) expect(readPlayerMessage(other)).toBeNull()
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

  /** What the watcher makes of each message, in turn. */
  const watched = (...messages: Array<[event: string, time?: number]>) => {
    const started = playbackWatcher()
    return messages.map(([event, time]) => started({ player: 'beamcube', event, time, duration: 7200 }))
  }

  test('it has started once its time moves on', () => {
    expect(watched(['ready', 0], ['play', 0], ['time', 0.09], ['time', 1.1])).toEqual([false, false, false, true])
    // Going on from an hour in, it says 'play' at 0 while it changes source
    expect(watched(['play', 3600], ['time', 3600], ['seeked', 3600.07], ['play', 0], ['time', 3601.65], ['time', 3602.65])).toEqual([false, false, false, false, false, true])
    expect(watched(['time', 600], ['time', 30], ['time', 31])).toEqual([false, false, true])
  })

  test('a jump isn’t the film moving on', () => {
    expect(watched(['time', 0], ['seeked', 600], ['time', 600], ['time', 601])).toEqual([false, false, false, true])
  })

  test('saying "play" isn’t playing, and nor is the time it was told to start at', () => {
    expect(watched(['ready', 0], ['play', 0], ['play', 0], ['play', 3600], ['pause', 3600])).not.toContain(true)
    expect(watched(['ready', 600], ['time', 600], ['time', 600.1])).not.toContain(true)
    expect(watched(['ready'], ['time'], ['error'], ['episode', 5])).not.toContain(true)
  })

  test('the other players’ reports count as they come', () => {
    expect(playbackWatcher()({ type: 'PLAYER_EVENT' })).toBe(true)
    expect(playbackWatcher()({ type: 'MEDIA_DATA', data: {} })).toBe(true)
    for (const nothing of [null, undefined, 'x', {}, { type: 'other' }]) expect(playbackWatcher()(nothing)).toBe(false)
  })

  test('Sol’s history isn’t playing, nor is its "play": its time has to be past 0', () => {
    const started = playbackWatcher('vidy')
    const told = (event: string, at: object) => started({ type: 'PLAYER_EVENT', data: { event, duration: 8886, id: '27205', season: 1, episode: 1, ...at } })
    expect(started({ type: 'MEDIA_DATA', data: '{}' })).toBe(false)
    expect(started({ type: 'MEDIA_DATA', data: '{"movie-27205":{"progress":{"duration":148,"watched":0}}}' })).toBe(false)
    expect(told('play', { timestamp: 0, progress: 0 })).toBe(false)
    expect(told('timeupdate', { currentTime: 0 })).toBe(false)
    expect(told('timeupdate', { currentTime: 0.19 })).toBe(true)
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

  test('and to the player of another site in its page, for what it doesn’t hold itself', () => {
    const sent: unknown[] = []
    const inside = { postMessage: (message: unknown, origin: string) => void sent.push([message, origin]) }
    const frame = { contentWindow: { postMessage: () => {}, length: 1, 0: inside } } as unknown as HTMLIFrameElement
    sendBeamcubeCommand(frame, { command: 'pause' })
    sendBeamcubeCommand(frame, { command: 'seek', time: 90 })
    sendBeamcubeCommand(frame, { command: 'seek', time: NaN })
    expect(sent).toEqual([
      [{ type: 'cinesrc:command', command: 'pause', args: [] }, 'https://cinesrc.st'],
      [{ type: 'cinesrc:command', command: 'seek', args: [90] }, 'https://cinesrc.st'],
    ])
  })
})
