import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import type { DebridRelease } from './debridApi'
import { MAX_AUTO_RELEASE_ATTEMPTS, hasWarmPlayback, planPlayback, preferWarmed, resetWarmForTests, takeWarmPlayback, warmPremiumPlay } from './premiumWarm'

const support = { hevc: false, av1: false }
const GB = 1024 ** 3

function release(name: string, overrides: Partial<DebridRelease> = {}): DebridRelease {
  return {
    id: name,
    name,
    info_hash: name.replace(/[^a-z0-9]/gi, '').padEnd(40, '0').slice(0, 40).toUpperCase(),
    seeders: '10',
    leechers: '1',
    size: String(4 * GB),
    num_files: '1',
    username: 'u',
    added: '0',
    category: '207',
    cached: false,
    ...overrides,
  }
}

const opts = { support, kbps: null, durationS: 7200, appConvertsAudio: false }

describe('planPlayback', () => {
  it('starts with the cached releases, keeping the best uncached one to download', () => {
    const cached = release('Film.2020.1080p.WEB-DL.x264.AAC', { cached: true })
    const uncached = release('Film.2020.720p.WEB-DL.x264.AAC')
    const plan = planPlayback([uncached, cached], opts)
    expect(plan.probing).toBe(false)
    expect(plan.queue.map((r) => r.name)).toEqual([cached.name])
    expect(plan.instant.map((r) => r.name)).toEqual([cached.name])
    expect(plan.uncachedFallback?.name).toBe(uncached.name)
  })

  it('probes the shared releases when nothing says what is cached — the unshared too, for an archive', () => {
    const shared = release('F1.2026.R21.Race.1080p.x264', { seeders: '50' })
    const unshared = release('F1.2026.R21.Race.720p.x264', { seeders: '0' })
    expect(planPlayback([shared, unshared], opts).queue.map((r) => r.name)).toEqual([shared.name])
    const archive = planPlayback([shared, unshared], { ...opts, probeUnseeded: true })
    expect(archive.probing).toBe(true)
    expect(archive.queue.map((r) => r.name)).toEqual([shared.name, unshared.name])
  })

  it('never lists more to probe than the player will try', () => {
    const many = Array.from({ length: 20 }, (_, i) => release(`Film.2020.1080p.WEB-DL.x264.AAC.v${i}`))
    expect(planPlayback(many, opts).queue).toHaveLength(MAX_AUTO_RELEASE_ATTEMPTS)
  })

  it('starts in the viewer’s preferred quality, the Quality menu still best first', () => {
    const uhd = release('Film.2020.2160p.WEB-DL.x265.AAC', { cached: true })
    const hd = release('Film.2020.1080p.WEB-DL.x264.AAC', { cached: true })
    const small = release('Film.2020.720p.WEB-DL.x264.AAC', { cached: true })
    const auto = planPlayback([uhd, hd, small], opts)
    const plan = planPlayback([uhd, hd, small], { ...opts, quality: '4K' })
    expect(auto.queue[0].name).toBe(hd.name)
    expect(plan.queue[0].name).toBe(uhd.name)
    expect(plan.instant.map((r) => r.name)).toEqual(auto.instant.map((r) => r.name))
    // No 1080p copy: 4K, never the 720p below it
    const hevc = { ...opts, support: { hevc: true, av1: false }, quality: '1080p' as const }
    expect(planPlayback([small, uhd], hevc).queue[0].name).toBe(uhd.name)
  })
})

describe('the 1080p floor', () => {
  const names = (releases: DebridRelease[]) => releases.map((r) => r.name)
  const cached = (name: string, gb: number) => release(name, { cached: true, size: String(gb * GB) })
  const heavy = cached('Film.2020.1080p.BluRay.x264.AAC', 8)
  const light = cached('Film.2020.1080p.WEB-DL.x264.AAC', 4)
  const small = cached('Film.2020.720p.WEB-DL.x264.AAC', 1)

  it('gives a slow line the lightest 1080p, not a 720p', () => {
    // 3 Mbit/s carries neither 1080p copy of a two-hour film (~4.8 and ~9.5 Mbit/s)
    expect(names(planPlayback([heavy, small, light], { ...opts, kbps: 3000 }).queue)).toEqual(names([light, heavy, small]))
  })

  it('takes a 1080p that needs converting over a 720p that plays as it is', () => {
    const dolby = cached('Film.2020.1080p.WEB-DL.DDP5.1.x264', 4)
    expect(planPlayback([small, dolby], opts).queue[0].name).toBe(dolby.name)
  })

  it('asks about shared 1080p copies before settling for a cached 720p', () => {
    const uncached = [1, 2, 3].map((n) => release(`Film.2020.1080p.WEB-DL.x264.AAC.v${n}`))
    const plan = planPlayback([small, ...uncached], opts)
    expect(plan.probing).toBe(true)
    expect(names(plan.queue)).toEqual(names([uncached[0], uncached[1], small]))
    expect(names(plan.instant)).toEqual([small.name])
  })

  it('plays what there is when there is no 1080p copy at all', () => {
    const plan = planPlayback([small], opts)
    expect(plan.probing).toBe(false)
    expect(names(plan.queue)).toEqual([small.name])
  })

  it('keeps the wanted language ahead of the floor, and a cinema recording behind it', () => {
    const hindi = cached('Film.2020.1080p.WEB-DL.Hindi.x264.AAC', 4)
    expect(planPlayback([hindi, small], opts).queue[0].name).toBe(small.name)
    const cam = cached('Film.2020.1080p.HDCAM.x264.AAC', 2)
    expect(planPlayback([cam, small], opts).queue[0].name).toBe(small.name)
  })
})

describe('warmPremiumPlay', () => {
  const realFetch = globalThis.fetch
  let posts: Array<{ url: string; body: Record<string, unknown> }>

  beforeEach(() => {
    resetWarmForTests()
    posts = []
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      posts.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> })
      return new Response(JSON.stringify({ status: 'ready', directUrl: 'https://rd/x.mkv' }), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  const film = release('Film.2020.1080p.WEB-DL.x264.AAC', { cached: true })
  const target = { releases: async () => [film], file: { season: 1, episode: 2 }, durationS: 2700 }

  it('gets the first release ready through /debrid/warm, once, and hands the answer over once', async () => {
    await warmPremiumPlay(target)
    await warmPremiumPlay(target)
    expect(posts).toHaveLength(1)
    expect(posts[0].url).toEndWith('/debrid/warm')
    expect(posts[0].body).toMatchObject({ hash: film.info_hash, season: 1, episode: 2, instantOnly: true })

    expect(takeWarmPlayback(film, { season: 1, episode: 3 })).toBeNull()
    const answer = takeWarmPlayback(film, { season: 1, episode: 2 })
    expect(await answer).toMatchObject({ status: 'ready' })
    expect(takeWarmPlayback(film, { season: 1, episode: 2 })).toBeNull()
  })

  it('does nothing when there is nothing to start, and never throws', async () => {
    await warmPremiumPlay({ ...target, releases: async () => [] })
    await warmPremiumPlay({ ...target, releases: async () => Promise.reject(new Error('down')) })
    expect(posts).toHaveLength(0)
  })

  it('plays the release got ready first when it is near the top of the player\'s own order', async () => {
    const best = release('Film.2020.2160p.WEB-DL.x265.AAC', { cached: true })
    const second = release('Film.2020.1080p.WEB-DL.x264.AAC', { cached: true })
    const third = release('Film.2020.1080p.BluRay.x264.AAC', { cached: true })
    const fourth = release('Film.2020.720p.WEB-DL.x264.AAC', { cached: true })
    const file = { season: 1, episode: 2 }

    // The warm-up chose the 1080p (it saw a slower connection than the player does)
    await warmPremiumPlay({ ...target, releases: async () => [second] })
    expect(hasWarmPlayback(second, file)).toBe(true)
    expect(hasWarmPlayback(second, { season: 1, episode: 3 })).toBe(false)
    expect(preferWarmed([best, second, third], file).map((r) => r.name)).toEqual([second.name, best.name, third.name])
    // Already first, or nothing warm: the order stands
    expect(preferWarmed([second, best], file).map((r) => r.name)).toEqual([second.name, best.name])
    expect(preferWarmed([best, third], file).map((r) => r.name)).toEqual([best.name, third.name])

    // Too far down the player's order: not worth playing over the better ones
    resetWarmForTests()
    await warmPremiumPlay({ ...target, releases: async () => [fourth] })
    expect(preferWarmed([best, second, third, fourth], file).map((r) => r.name)).toEqual([best.name, second.name, third.name, fourth.name])
  })

  it('stands down when Play already asked for that release itself', async () => {
    // The player found nothing ready and asks Real-Debrid on its own…
    expect(takeWarmPlayback(film, { season: 1, episode: 2 })).toBeNull()
    // …so a warm-up arriving afterwards doesn't ask a second time
    await warmPremiumPlay(target)
    expect(posts).toHaveLength(0)
  })
})

