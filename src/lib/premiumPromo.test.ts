import { describe, expect, test } from 'bun:test'
import { daysWord, promoDaysLeft, promoEndDay, promoRunning } from './premiumPromo'

const DAY = 86_400_000

describe('premiumPromo helpers', () => {
  test('running only while active and before its end', () => {
    const now = Date.parse('2026-12-11T10:00:00Z')
    const promo = { active: true, startedAt: '2026-12-11T00:00:00Z', endsAt: '2026-12-21T00:00:00Z' }
    expect(promoRunning(promo, now)).toBe(true)
    // The answer may be minutes old: past its end it is over, whatever it said
    expect(promoRunning(promo, Date.parse('2026-12-21T00:00:01Z'))).toBe(false)
    expect(promoRunning({ ...promo, active: false }, now)).toBe(false)
    expect(promoRunning(undefined, now)).toBe(false)
  })

  test('days left count a part day as one', () => {
    const now = Date.parse('2026-12-11T10:00:00Z')
    expect(promoDaysLeft(new Date(now + 10 * DAY).toISOString(), now)).toBe(10)
    expect(promoDaysLeft(new Date(now + 9.2 * DAY).toISOString(), now)).toBe(10)
    expect(promoDaysLeft(new Date(now + 3_600_000).toISOString(), now)).toBe(1)
    expect(promoDaysLeft(new Date(now - DAY).toISOString(), now)).toBe(0)
    expect(daysWord(1)).toBe('1 day')
    expect(daysWord(10)).toBe('10 days')
  })

  test('the last free day is named — an end in the small hours is the day before', () => {
    const local = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).toISOString()
    expect(promoEndDay(local(2026, 12, 21, 0, 40), 'en-GB')).toBe('Sunday 20 December')
    expect(promoEndDay(local(2026, 12, 20, 18, 0), 'en-GB')).toBe('Sunday 20 December')
    expect(promoEndDay(local(2026, 12, 21, 9, 0), 'en-GB')).toBe('Monday 21 December')
  })
})
