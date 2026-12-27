import { describe, expect, test } from 'bun:test'
import type { BeamcubeEvent } from '@/lib/playerReport'
import { earthTimeAfter, type EarthTime } from './earthTime'

const FILM_S = 8886
const after = (...events: [BeamcubeEvent['event'], number?][]) =>
  events.reduce<EarthTime | null>((was, [event, time]) => earthTimeAfter(was, { event, time, duration: event === 'ready' ? 0 : FILM_S }), null)

describe('where Earth’s film is', () => {
  test('and that it plays, from what its player posts', () => {
    expect(after(['ready', 0], ['play', 0], ['time', 0.2], ['time', 1.2])).toEqual({ at: 1.2, duration: FILM_S, paused: false })
    expect(after(['play', 0], ['time', 5], ['pause', 5.6])).toEqual({ at: 5.6, duration: FILM_S, paused: true })
    expect(after(['pause', 5.6], ['play', 5.6])).toMatchObject({ at: 5.6, paused: false })
  })

  test('a player that waits to be told is paused: OK starts it', () => {
    expect(after(['ready', 0])).toMatchObject({ paused: true })
  })

  test('a film sent elsewhere while paused stays paused', () => {
    expect(after(['pause', 600], ['time', 900], ['seeked', 900])).toMatchObject({ at: 900, paused: true })
  })

  test('a film that moves plays, whether or not it said so', () => {
    expect(after(['ready', 0], ['time', 0.1], ['time', 1.1])).toMatchObject({ at: 1.1, paused: false })
  })

  test('what it was told stands, whatever time was still on its way', () => {
    const playing: EarthTime = { at: 60, duration: 1560, paused: false }
    const time = (at: number): BeamcubeEvent => ({ event: 'time', time: at, duration: 1560 })
    expect(earthTimeAfter(playing, time(60.8), true)).toMatchObject({ at: 60.8, paused: true })
    // Skipped while paused: it lands a hair further on than it was sent, and hasn't started playing
    expect(earthTimeAfter({ ...playing, at: 90, paused: true }, time(90.02), true)).toMatchObject({ paused: true })
    // A film that goes on after that does play: they used its own buttons
    expect(earthTimeAfter({ ...playing, paused: true }, time(61))).toMatchObject({ paused: false })
    expect(earthTimeAfter(playing, { event: 'pause', time: 61 }, false)).toMatchObject({ paused: true })
  })

  test('"play" at 0 while it changes source isn’t the top of the film', () => {
    expect(after(['time', 3600], ['time', 3601], ['play', 0])).toMatchObject({ at: 3601, paused: false })
  })
})
