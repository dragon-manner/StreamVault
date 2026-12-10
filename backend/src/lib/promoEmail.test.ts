import { describe, expect, it } from 'bun:test'
import { buildPromoEmail, greetingName } from './promoEmail'

describe('buildPromoEmail', () => {
  const email = buildPromoEmail('riley@example.com', { name: 'Riley Tester', days: 10, lastDay: 'Sunday 20 December' })

  it('is a plain-text note, no HTML (so it reads as a note, not a campaign)', () => {
    expect(email.html).toBeUndefined()
    expect(email.to).toBe('riley@example.com')
    expect(email.subject).toBe('Premium is free for everyone for the next 10 days')
  })

  it('greets by first name and says until when, with the app links, signed by the team', () => {
    expect(email.text.startsWith('Hi Riley,\n')).toBe(true)
    expect(email.text).toContain('For the next 10 days, until Sunday 20 December, Premium is free for everyone')
    expect(email.text).toContain('https://stream-vault.site/apk')
    expect(email.text.trimEnd().endsWith('Team StreamVault')).toBe(true)
  })

  it('greets without a name when there is none fit to use', () => {
    expect(buildPromoEmail('x@example.com', { name: 'x@example.com', days: 1, lastDay: 'Friday' }).text.startsWith('Hi,\n')).toBe(true)
    expect(greetingName('  ')).toBeNull()
    expect(buildPromoEmail('x@example.com', { days: 1, lastDay: 'Friday' }).subject).toBe('Premium is free for everyone for the next 1 day')
  })
})
