import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'
import { createDatabaseFetch } from './databaseFetch'

afterEach(() => setSystemTime())

describe('the database while it is shut off', () => {
  it('is asked once in a while, and everybody gets its answer', async () => {
    setSystemTime(new Date('2026-12-30T12:00:00Z'))
    let asked = 0
    let status = 402
    const databaseFetch = createDatabaseFetch(async () => {
      asked++
      return new Response(JSON.stringify(status === 402 ? { message: 'exceed_egress_quota' } : [{ id: 1 }]), { status })
    })

    for (let i = 0; i < 50; i++) {
      const res = await databaseFetch('https://db.example/rest/v1/User')
      expect([res.status, await res.json()]).toEqual([402, { message: 'exceed_egress_quota' }])
    }
    expect(asked).toBe(1)

    // Back: one call finds out, and then it's asked as always
    status = 200
    setSystemTime(new Date('2026-12-30T12:00:31Z'))
    const [first, second] = await Promise.all([databaseFetch('https://db.example/a'), databaseFetch('https://db.example/b')])
    expect([first.status, second.status]).toEqual([200, 402])
    expect((await databaseFetch('https://db.example/c')).status).toBe(200)
    expect(asked).toBe(3)
  })

  it('leaves every other answer alone, failures included', async () => {
    let asked = 0
    const databaseFetch = createDatabaseFetch(async () => {
      asked++
      return new Response('{}', { status: 500 })
    })
    await databaseFetch('https://db.example/a')
    expect((await databaseFetch('https://db.example/a')).status).toBe(500)
    expect(asked).toBe(2)
  })
})
