/** Real-Debrid's calls taking turns: how many a minute, who goes first, and what happens when it says "slow down". */
import { describe, expect, it } from 'bun:test'
import { createPace, type PaceLane, type PaceTiming } from './debridPace'

const make = (timing: Partial<PaceTiming> = {}) => {
  const pace = createPace(() => new Error('busy'))
  // 1,200 a minute: one every 50 ms
  pace.reset({ perMinute: 1200, burst: 4, patienceMs: 5000, ...timing })
  return pace
}

describe('the pace of calls', () => {
  it('lets a few out at once and spreads the rest', async () => {
    const pace = make()
    const startedAt = Date.now()
    const at: number[] = []
    await Promise.all(Array.from({ length: 10 }, () => pace.turn().then(() => at.push(Date.now() - startedAt))))
    expect(at.filter((ms) => ms < 25)).toHaveLength(4)
    // The other six, 50 ms apart
    expect(at[9]).toBeGreaterThan(270)
    expect(at[9]).toBeLessThan(500)
  })

  it('keeps to the limit in the long run whatever the crowd', async () => {
    const pace = make({ perMinute: 6000, burst: 5, patienceMs: 300 })
    let out = 0
    let refused = 0
    await Promise.all(Array.from({ length: 1000 }, () => pace.turn().then(() => out++, () => refused++)))
    // 5 at once and 100 a second for 0.3 s
    expect(out).toBeGreaterThan(20)
    expect(out).toBeLessThanOrEqual(37)
    expect(out + refused).toBe(1000)
  })

  it('finishes films half way before beginning others', async () => {
    const pace = make({ burst: 1 })
    await pace.turn()
    const order: PaceLane[] = []
    const lanes: PaceLane[] = ['begin', 'begin', 'finish', 'finish']
    await Promise.all(lanes.map((lane) => pace.turn(lane).then(() => order.push(lane))))
    expect(order).toEqual(['finish', 'finish', 'begin', 'begin'])
  })

  it('leaves calls for films being started when media info asks', async () => {
    const pace = make({ burst: 8, perMinute: 60, patienceMs: 40 })
    const infos = await Promise.allSettled(Array.from({ length: 8 }, () => pace.turn('later')))
    expect(infos.filter((r) => r.status === 'fulfilled').length).toBeLessThan(7)
    await pace.turn()
  })

  it('stops everybody for as long as Real-Debrid asks', async () => {
    const pace = make()
    pace.hold(120)
    const startedAt = Date.now()
    await pace.turn()
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(115)
  })

  it('tells who has waited too long that it is busy', async () => {
    const pace = make({ patienceMs: 30 })
    pace.hold(10_000)
    expect(await pace.turn().catch((err: Error) => err.message)).toBe('busy')
  })
})

describe('work ahead of Play', () => {
  it('begins only while there is plenty left, a few at a time', async () => {
    const pace = make({ burst: 10, perMinute: 60 })
    const done = [pace.beginAhead(), pace.beginAhead(), pace.beginAhead()]
    expect(done.every((d) => typeof d === 'function')).toBe(true)
    expect(pace.beginAhead()).toBeNull()
    done[0]?.()
    // Twice is still once
    done[0]?.()
    expect(pace.beginAhead()).not.toBeNull()
    expect(pace.beginAhead()).toBeNull()

    done[1]?.()
    await Promise.all(Array.from({ length: 6 }, () => pace.turn()))
    expect(pace.beginAhead()).toBeNull()
  })

  it('never while Real-Debrid wants a pause', () => {
    const pace = make()
    pace.hold(1000)
    expect(pace.beginAhead()).toBeNull()
  })
})
