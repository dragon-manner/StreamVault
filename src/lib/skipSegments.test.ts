import { describe, expect, it } from 'bun:test'
import { creditsStart, hasSkipSegments, skipOffer, type SkipSegments } from './skipSegments'

const none: SkipSegments = { intro: [], recap: [], credits: [], preview: [] }

// Breaking Bad S1E1 as TheIntroDB times it, plus a made-up recap
const episode: SkipSegments = {
  ...none,
  recap: [{ start: 0, end: 42 }],
  intro: [{ start: 228.6, end: 246.5 }],
  credits: [{ start: 3432.9, end: null }],
}

describe('skipOffer', () => {
  it('offers the recap, then the intro, while each plays', () => {
    expect(skipOffer(episode, 5)).toEqual({ kind: 'recap', to: 42, from: 0 })
    expect(skipOffer(episode, 230)).toEqual({ kind: 'intro', to: 246.5, from: 228.6 })
  })

  it('offers nothing between them, nor in the last two seconds of one', () => {
    expect(skipOffer(episode, 100)).toBeNull()
    expect(skipOffer(episode, 245)).toBeNull()
    expect(skipOffer(episode, 40.5)).toBeNull()
  })

  it('offers nothing without segments', () => {
    expect(skipOffer(null, 10)).toBeNull()
    expect(skipOffer(none, 10)).toBeNull()
  })
})

describe('creditsStart', () => {
  it('is where the credits start, in the last quarter of the file', () => {
    expect(creditsStart(episode, 3480)).toBe(3432.9)
  })

  it('takes a preview that starts before the credits (anime)', () => {
    const anime: SkipSegments = { ...none, credits: [{ start: 1424.8, end: 1434 }], preview: [{ start: 1424.7, end: null }] }
    expect(creditsStart(anime, 1440)).toBe(1424.7)
  })

  it('ignores credits that don’t fit the file: too early, past its end, or no length known', () => {
    expect(creditsStart(episode, 6000)).toBeNull() // a much longer cut: would end it at 57%
    expect(creditsStart(episode, 3430)).toBeNull() // after this file ends
    expect(creditsStart(episode, 0)).toBeNull()
    expect(creditsStart(null, 3480)).toBeNull()
  })
})

describe('hasSkipSegments', () => {
  it('says whether anything is known', () => {
    expect(hasSkipSegments(episode)).toBe(true)
    expect(hasSkipSegments(none)).toBe(false)
    expect(hasSkipSegments(null)).toBe(false)
  })
})
