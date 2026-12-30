/**
 * Real-Debrid's links (lib/debridLinks): used again rather than asked for
 * twice, waited for while it refuses new ones, and left to the plays.
 */

import { beforeEach, describe, expect, it } from 'bun:test'
import { createLinkDesk, linkKey, LinkNotAhead, type DebridDownload, type DebridUnrestricted, type LinkDesk } from './debridLinks'

const BUSY = new Error('fair_usage_limit')
const GONE = new Error('unavailable_file')
const link = (n: number) => `https://real-debrid.com/d/FILE${String(n).padStart(9, '0')}`
const made = (of: string, tag = 'new'): DebridUnrestricted => ({
  id: `${tag}-${linkKey(of)}`,
  filename: 'Film.mkv',
  mimeType: 'video/x-matroska',
  filesize: 1,
  link: of,
  host: 'real-debrid.com',
  download: `https://1-4.download.real-debrid.com/d/${tag}/Film.mkv`,
  streamable: 1,
})
const row = (of: string, ageMs: number): DebridDownload => {
  const { streamable: _streamable, ...rest } = made(of, 'old')
  return { ...rest, generated: new Date(Date.now() - ageMs).toISOString() }
}
const HOUR = 60 * 60_000
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Links asked of Real-Debrid, in order. */
let asked: string[]
let refusing: boolean
/** Refused whatever happens to the rest. */
let refusedLinks: Set<string>
let history: DebridDownload[]
let desk: LinkDesk

/** As quick as a test: the pace only holds back where a test says so. */
const TIMING = { probeEveryMs: 20, aheadQuietMs: 60, aheadPerMinute: 3, perMinute: 600_000, burst: 1000 }

beforeEach(() => {
  asked = []
  refusing = false
  refusedLinks = new Set()
  history = []
  desk = createLinkDesk({
    unrestrict: async (of) => {
      asked.push(of)
      await sleep(1)
      if (refusing || refusedLinks.has(of)) throw BUSY
      return made(of)
    },
    downloads: async () => history,
    isBusy: (err) => err === BUSY,
    busy: () => BUSY,
  })
  desk.reset(TIMING)
})

describe('a link already made', () => {
  it('is used again, and asked for once by everyone who wants it now', async () => {
    const [a, b] = await Promise.all([desk.get(link(1)), desk.get(link(1))])
    expect(a).toEqual(b)
    await desk.get(link(1))
    expect(asked).toEqual([link(1)])
  })

  it('serves a crowd on the same film: one link, also when they all came during a block', async () => {
    const crowd = (n: number, of: string) => Promise.all(Array.from({ length: n }, () => desk.get(of, { patienceMs: 2000 })))
    expect(new Set((await crowd(200, link(1))).map((l) => l.id)).size).toBe(1)
    expect(asked).toEqual([link(1)])

    asked = []
    refusing = true
    const waiting = crowd(200, link(2))
    await sleep(50)
    refusing = false
    expect(new Set((await waiting).map((l) => l.id)).size).toBe(1)
    // The first call, then one every 20 ms: not one per viewer
    expect(asked.length).toBeLessThanOrEqual(6)
  })

  it('is known by the file it stands for, however long Real-Debrid wrote its id', async () => {
    await desk.get(link(1))
    await desk.get(`${link(1)}XYZ`)
    expect(asked).toHaveLength(1)
  })

  it('survives a restart: the account lists the links it made', async () => {
    history = [row(link(1), HOUR), row(link(2), 30 * HOUR)]
    desk.prime()
    await sleep(5)
    expect((await desk.get(link(1))).id).toStartWith('old-')
    // Too old to be handed out while a new one can be had
    expect((await desk.get(link(2))).id).toStartWith('new-')
    expect(asked).toEqual([link(2)])
  })
})

describe('while Real-Debrid refuses new links', () => {
  it('an older one plays at once', async () => {
    history = [row(link(1), 20 * HOUR)]
    refusing = true
    expect((await desk.get(link(1), { patienceMs: 1000 })).id).toStartWith('old-')
  })

  it('but not one about to run out', async () => {
    history = [row(link(1), 6 * 24 * HOUR)]
    refusing = true
    expect(await desk.get(link(1)).catch((e: unknown) => e)).toBe(BUSY)
  })

  it('everyone waits in one line, asked for by one call at a time, and gets a link when it’s over', async () => {
    refusing = true
    const plays = [1, 2, 3, 4, 5, 6].map((n) => desk.get(link(n), { patienceMs: 2000 }))
    await sleep(110)
    // Six viewers for ~5 tries' time: their first calls, then one every 20 ms between them all
    expect(asked.length).toBeLessThanOrEqual(6 + 6)
    refusing = false
    const links = await Promise.all(plays)
    expect(links.map((l) => l.link)).toEqual([1, 2, 3, 4, 5, 6].map(link))
  })

  it('a viewer who has waited long enough hears why', async () => {
    refusing = true
    const started = Date.now()
    expect(await desk.get(link(1), { patienceMs: 70 }).catch((e: unknown) => e)).toBe(BUSY)
    expect(Date.now() - started).toBeGreaterThanOrEqual(60)
    expect(Date.now() - started).toBeLessThan(400)
  })

  it('a viewer who left is out of the line: no link is spent on them', async () => {
    refusing = true
    const left = new AbortController()
    const gone = desk.get(link(1), { patienceMs: 2000, signal: left.signal }).catch((e: unknown) => e)
    const stays = desk.get(link(2), { patienceMs: 2000 })
    await sleep(10)
    left.abort()
    expect(await gone).toBe(BUSY)
    asked = []
    refusing = false
    await stays
    await sleep(30)
    expect(asked).toEqual([link(2)])
  })

  it('one file it won’t give doesn’t hold up the others', async () => {
    refusedLinks.add(link(1))
    const stuck = desk.get(link(1), { patienceMs: 300 }).catch((e: unknown) => e)
    await sleep(5)
    expect((await desk.get(link(2), { patienceMs: 300 })).link).toBe(link(2))
    expect(await stuck).toBe(BUSY)
  })
})

it('a link that doesn’t exist any more fails at once', async () => {
  const broken = createLinkDesk({ unrestrict: async () => Promise.reject(GONE), downloads: async () => [], isBusy: (err) => err === BUSY, busy: () => BUSY })
  expect(await broken.get(link(1), { patienceMs: 1000 }).catch((e: unknown) => e)).toBe(GONE)
})

describe('a link ahead of Play', () => {
  it('is asked for while there’s room, plays included', async () => {
    await desk.get(link(1), { ahead: true })
    await desk.get(link(2))
    await desk.get(link(3))
    expect(await desk.get(link(4), { ahead: true }).catch((e: unknown) => e)).toBeInstanceOf(LinkNotAhead)
    // One already made costs nothing; a play is never turned away
    expect((await desk.get(link(1), { ahead: true })).link).toBe(link(1))
    expect((await desk.get(link(4))).link).toBe(link(4))
  })

  it('isn’t asked for while Real-Debrid refuses, nor for a while after', async () => {
    refusing = true
    await desk.get(link(1)).catch(() => {})
    refusing = false
    asked = []
    expect(await desk.get(link(2), { ahead: true }).catch((e: unknown) => e)).toBeInstanceOf(LinkNotAhead)
    expect(asked).toEqual([])
    await sleep(65)
    await desk.get(link(3), { patienceMs: 100 })
    expect((await desk.get(link(2), { ahead: true })).link).toBe(link(2))
  })
})

describe('the pace of new links', () => {
  it('a few at once, then evenly', async () => {
    desk.reset({ ...TIMING, perMinute: 1200, burst: 2 })
    const startedAt = Date.now()
    const at = await Promise.all([1, 2, 3, 4, 5].map((n) => desk.get(link(n), { patienceMs: 2000 }).then(() => Date.now() - startedAt)))
    expect(at[1]).toBeLessThan(40)
    // Three more, 50 ms apart
    expect(at[4]).toBeGreaterThan(130)
  })

  it('those still waiting for their turn when Real-Debrid refuses go into the line, not after the refusal', async () => {
    desk.reset({ ...TIMING, perMinute: 1200, burst: 1 })
    refusing = true
    const crowd = [1, 2, 3, 4, 5, 6].map((n) => desk.get(link(n), { patienceMs: 5000 }))
    await sleep(200)
    // The one refused, and the calls that see whether it's over
    expect(asked.length).toBeLessThanOrEqual(5)
    refusing = false
    expect((await Promise.all(crowd)).map((r) => r.link)).toEqual([1, 2, 3, 4, 5, 6].map(link))
  })

  it('nobody waits longer than they said, though the link is still made for the next', async () => {
    desk.reset({ ...TIMING, perMinute: 600, burst: 1 })
    await desk.get(link(1))
    expect(await desk.get(link(2), { patienceMs: 20 }).catch((err: unknown) => err)).toBe(BUSY)
    await sleep(120)
    asked = []
    expect((await desk.get(link(2))).link).toBe(link(2))
    expect(asked).toEqual([])
  })

  it('is less after a refusal, and creeps up again', async () => {
    desk.reset({ ...TIMING, perMinute: 1200, burst: 1 })
    /** How long five links take: 50 ms apart at 1,200 a minute, ~83 at 0.6 of it. */
    const five = async (from: number) => {
      const startedAt = Date.now()
      await Promise.all([0, 1, 2, 3, 4].map((n) => desk.get(link(from + n), { patienceMs: 5000 })))
      return Date.now() - startedAt
    }
    const usual = await five(10)
    refusing = true
    const waited = desk.get(link(1), { patienceMs: 5000 })
    await sleep(60)
    refusing = false
    await waited
    await sleep(100)
    expect(await five(20)).toBeGreaterThan(usual * 1.3)
  })
})
