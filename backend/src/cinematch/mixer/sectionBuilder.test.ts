import { describe, expect, it } from 'bun:test'
import { fitsSeedRow } from './sectionBuilder'
import type { RecentItem, ScoredCandidate, UserProfile } from '../types'

const pick = (genreIds: number[], originalLanguage: string): ScoredCandidate =>
  ({ tmdbId: 1, mediaType: 'movie', title: 'Pick', genreIds, originalLanguage }) as ScoredCandidate
const seed = (genreIds: number[], language: string): RecentItem => ({ tmdbId: 9, mediaType: 'movie', title: 'Seed', weight: 1, genreIds, language })
const profile = (languageVector: Record<string, number>): UserProfile => ({ languageVector }) as UserProfile

describe('fitsSeedRow', () => {
  it("keeps to the seed's language unless the user watches a lot in the pick's", () => {
    const pk = seed([35, 18], 'hi')
    expect(fitsSeedRow(pick([35, 18], 'hi'), pk, profile({ hi: 1 }))).toBe(true)
    expect(fitsSeedRow(pick([35, 18], 'en'), pk, profile({ hi: 1 }))).toBe(false)
    expect(fitsSeedRow(pick([35, 18], 'en'), pk, profile({ en: 0.7, hi: 0.3 }))).toBe(true)
  })

  it('keeps animated and live-action titles apart', () => {
    const darkKnight = seed([18, 28, 80], 'en')
    expect(fitsSeedRow(pick([16, 28, 80], 'en'), darkKnight, profile({ en: 1 }))).toBe(false)
    expect(fitsSeedRow(pick([16, 10751], 'en'), seed([16, 10751], 'en'), profile({ en: 1 }))).toBe(true)
  })

  it('lets everything through when the seed is unknown', () => {
    expect(fitsSeedRow(pick([16], 'ja'), undefined, profile({ en: 1 }))).toBe(true)
  })
})
