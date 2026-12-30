import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, setSystemTime } from 'bun:test'

// premiumPromo imports the Supabase client, which throws on load without keys (as in CI)
let answer: { data: { value: unknown } | null; error: { message: string } | null } = { data: null, error: null }
const query = { select: () => query, eq: () => query, maybeSingle: async () => answer }
mock.module('./supabase', () => ({ supabaseAdmin: { from: () => query } }))

let promo: typeof import('./premiumPromo')

beforeAll(async () => {
  promo = await import('./premiumPromo')
})

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-12-10T12:00:00.000Z')

describe('promoFromSetting', () => {
  it('is running between its start and its end, and over after', () => {
    const setting = { startedAt: '2026-12-10T10:00:00.000Z', endsAt: '2026-12-20T10:00:00.000Z' }
    expect(promo.promoFromSetting(setting, NOW)).toEqual({ active: true, ...setting })
    expect(promo.promoFromSetting(setting, Date.parse(setting.endsAt))).toEqual({ active: false, ...setting })
    expect(promo.promoFromSetting(setting, Date.parse('2026-12-10T09:00:00.000Z')).active).toBe(false)
  })

  it('reads anything else as no promo', () => {
    const none = { active: false, startedAt: null, endsAt: null }
    expect(promo.promoFromSetting(null, NOW)).toEqual(none)
    expect(promo.promoFromSetting({ startedAt: 'soon', endsAt: '2026-12-20T10:00:00.000Z' }, NOW)).toEqual(none)
    expect(promo.promoFromSetting({ endsAt: '2026-12-20T10:00:00.000Z' }, NOW)).toEqual(none)
  })
})

describe('promoDays', () => {
  it('takes a whole number of days from 1 to 90', () => {
    expect(promo.promoDays(10)).toBe(10)
    expect(promo.promoDays(1)).toBe(1)
    expect(promo.promoDays(90)).toBe(90)
    for (const bad of [0, -3, 91, 2.5, '10', null, undefined]) expect(promo.promoDays(bad)).toBeNull()
  })
})

describe('startedPromoSetting', () => {
  it('starts a new period now, ending that many days later', () => {
    const none = promo.promoFromSetting(null, NOW)
    expect(promo.startedPromoSetting(none, 10, NOW)).toEqual({
      startedAt: new Date(NOW).toISOString(),
      endsAt: new Date(NOW + 10 * DAY).toISOString(),
    })
  })

  it('keeps a running period’s start (the app’s notice isn’t shown again), moving only its end', () => {
    const running = promo.promoFromSetting({ startedAt: '2026-12-08T12:00:00.000Z', endsAt: '2026-12-18T12:00:00.000Z' }, NOW)
    expect(promo.startedPromoSetting(running, 3, NOW)).toEqual({
      startedAt: '2026-12-08T12:00:00.000Z',
      endsAt: new Date(NOW + 3 * DAY).toISOString(),
    })
  })

  it('starts afresh after a period that ended', () => {
    const over = promo.promoFromSetting({ startedAt: '2026-11-01T12:00:00.000Z', endsAt: '2026-11-11T12:00:00.000Z' }, NOW)
    expect(promo.startedPromoSetting(over, 10, NOW).startedAt).toBe(new Date(NOW).toISOString())
  })
})

describe('getPremiumPromo while the database is down', () => {
  const DOWN = { data: null, error: { message: 'Service for this project is restricted' } }

  beforeEach(() => {
    promo.__test.reset()
    setSystemTime(new Date('2026-12-30T12:00:00.000Z'))
  })
  afterEach(() => {
    promo.__test.reset()
    setSystemTime()
  })

  it('keeps the running free period on a server that has just started, until its end', async () => {
    answer = DOWN
    expect(await promo.getPremiumPromo()).toEqual({ active: true, startedAt: '2026-12-10T19:01:37.310Z', endsAt: '2027-03-29T10:41:27.720Z' })
    setSystemTime(new Date('2027-03-29T10:41:28.000Z'))
    expect((await promo.getPremiumPromo()).active).toBe(false)
  })

  it('goes by what the database last said once it has answered', async () => {
    const stopped = { startedAt: '2026-12-10T19:01:37.310Z', endsAt: '2026-12-29T00:00:00.000Z' }
    answer = { data: { value: stopped }, error: null }
    expect(await promo.getPremiumPromo()).toEqual({ active: false, ...stopped })
    answer = DOWN
    setSystemTime(new Date('2026-12-30T12:05:00.000Z'))
    expect(await promo.getPremiumPromo()).toEqual({ active: false, ...stopped })
  })

  it('takes "never set" from the database as no promo', async () => {
    answer = { data: null, error: null }
    expect((await promo.getPremiumPromo()).active).toBe(false)
  })
})
