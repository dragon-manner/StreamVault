import { describe, expect, test } from 'bun:test'
import { DONE, watchedFraction, type WatchClock } from './watchClock'

const minutes = (n: number) => n * 60_000
const clock = (over: Partial<WatchClock> = {}): WatchClock => ({ startedAt: 0, from: 0, runtime: 100, reported: null, ...over })

describe('how far in the viewer is', () => {
  test('nothing is kept of the first half minute', () => {
    expect(watchedFraction(clock(), 'movie', 29_000)).toBeNull()
    expect(watchedFraction(clock({ reported: { position: 12, duration: 6000 } }), 'movie', minutes(50))).toBeNull()
  })

  test("the player's own word wins over the time it has been open", () => {
    expect(watchedFraction(clock({ reported: { position: 1500, duration: 6000 } }), 'movie', minutes(1))).toBe(0.25)
  })

  test('without one, the time open is added to where they left off', () => {
    expect(watchedFraction(clock(), 'movie', minutes(10))).toBeCloseTo(0.1)
    expect(watchedFraction(clock({ from: 0.5 }), 'movie', minutes(10))).toBeCloseTo(0.6)
  })

  test('an estimate never finishes anything; the player saying so does', () => {
    expect(watchedFraction(clock(), 'movie', minutes(500))).toBe(0.9)
    expect(watchedFraction(clock({ reported: { position: 5990, duration: 6000 } }), 'movie', minutes(1))).toBe(DONE)
  })
})
