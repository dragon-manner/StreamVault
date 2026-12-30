/**
 * Real-Debrid's download links: the one thing Premium runs out of.
 *
 * Every film that plays needs a link from POST /unrestrict/link, and one
 * account makes them for everybody. When Real-Debrid has had enough of that it
 * refuses every new link for about a minute ("fair_usage_limit", code 36), while
 * its other calls go on answering. Measured on production 2026-12-30: 12 films in
 * a row refused over ~60 s, then all of them fine. Each viewer's Play used to ask
 * four times in 12 s and then fail, and refused calls count against the account
 * too (api.real-debrid.com), so the more people waited, the worse it got.
 *
 * So links are looked after here:
 *
 *   1. One already made is used again. A link works for 7 days; it's handed out
 *      for REUSE_MS, and while Real-Debrid refuses new ones, up to OLDER_MS.
 *      GET /downloads lists every link the account made, so those survive a
 *      restart of this server: right after one, the first plays wait for it.
 *   2. While Real-Debrid refuses, one call at a time finds out when it's over.
 *      The viewers wait in line for it, and their films then start by themselves.
 *   3. New ones are asked for evenly. 14 films one after another were all given
 *      theirs; of 21 asked for three at a time, 12 were refused. How many a
 *      minute it really allows isn't known, so that's found out as it goes: a
 *      little more every minute without a refusal, a good deal less after one.
 *   4. Links got ahead of Play (POST /debrid/warm, on every title page that's
 *      opened) are only asked for while there's room. Plays come first.
 */

import { createPace } from './debridPace'
import { logger } from './logger'

export interface DebridUnrestricted {
  id: string
  filename: string
  mimeType: string
  filesize: number
  link: string
  host: string
  download: string
  streamable: number
}

/** A row of GET /downloads: a link the account made before. */
export type DebridDownload = Omit<DebridUnrestricted, 'streamable'> & { generated: string }

export interface LinkSource {
  /** POST /unrestrict/link, asked once. */
  unrestrict: (link: string) => Promise<DebridUnrestricted>
  /** GET /downloads, newest first. */
  downloads: () => Promise<DebridDownload[]>
  /** Real-Debrid said "not now", not "not this one". */
  isBusy: (err: unknown) => boolean
  /** The same, said by us: the wait was too long. */
  busy: () => Error
}

export interface LinkTiming {
  /** While Real-Debrid refuses, one call this often sees whether it's over. */
  probeEveryMs: number
  /** After a refusal, no links ahead of Play for this long. */
  aheadQuietMs: number
  /** A link ahead of Play is asked for only while fewer than this many links, plays included, were in the last minute. */
  aheadPerMinute: number
  /** Links asked for a minute, to begin with, and how many of them at once. */
  perMinute: number
  burst: number
}

const DEFAULT_TIMING: LinkTiming = {
  probeEveryMs: 5000,
  aheadQuietMs: 10 * 60_000,
  aheadPerMinute: Number(process.env.DEBRID_AHEAD_LINKS_PER_MINUTE || 6),
  perMinute: Number(process.env.DEBRID_LINKS_PER_MINUTE || 30),
  burst: 5,
}
/** After a refusal, this share of the links a minute there were; more again by so many every minute without one. */
const SLOWER = 0.6
const MORE_EVERY_MINUTE = 1.5
/** As shares of what it begins with. */
const LEAST = 0.4
const MOST = 2
/** The longest a call waits for its turn; whoever wants the link may give up on it sooner. */
const TURN_PATIENCE_MS = 80_000

const REUSE_MS = 24 * 60 * 60_000
/** Two days short of a link's end, so a film started on one doesn't outlive it. */
const OLDER_MS = 5 * 24 * 60 * 60_000
/** The account's list of links is read again this long after the last time, when a link is refused. */
const DOWNLOADS_FRESH_MS = 10 * 60_000
/** The most a play waits for that list when this server has only just started. */
const DOWNLOADS_WAIT_MS = 3000
const KNOWN_MAX = 5000
/** Waiting viewers served at once when Real-Debrid gives links again. */
const SERVED_AT_ONCE = 3
const MINUTE_MS = 60_000

/** A link wasn't asked for ahead of Play, to leave the account's allowance to the plays. Play asks for it. */
export class LinkNotAhead extends Error {
  constructor() {
    super('No link ahead of Play right now')
    this.name = 'LinkNotAhead'
  }
}

/** The file a link stands for: its id's first 13 characters. Real-Debrid writes some with 3 more. */
export function linkKey(link: string): string {
  return /real-debrid\.com\/d\/([A-Za-z0-9]{13})/.exec(link)?.[1] ?? link
}

export interface LinkRequest {
  /** Ahead of Play: never waits, and is refused (LinkNotAhead) when there's no room. */
  ahead?: boolean
  /** How long to wait for the link in all. While Real-Debrid refuses, not at all when not given. */
  patienceMs?: number
  /** The viewer has left: out of the line, so nobody's link is spent on them. */
  signal?: AbortSignal
}

interface Waiter {
  key: string
  link: string
  deadline: number
  resolve: (res: DebridUnrestricted) => void
  reject: (err: unknown) => void
}

export interface LinkDesk {
  get: (link: string, request?: LinkRequest) => Promise<DebridUnrestricted>
  /** Read the links made before this server started, once. */
  prime: () => void
  /** Tests only. */
  reset: (timing?: Partial<LinkTiming>) => void
}

export function createLinkDesk(source: LinkSource): LinkDesk {
  let timing = DEFAULT_TIMING
  const known = new Map<string, { at: number; res: DebridUnrestricted }>()
  const inFlight = new Map<string, Promise<DebridUnrestricted>>()
  /** When each link of the last minute was asked for. */
  let asked: number[] = []
  /** Real-Debrid refuses new links since then: null while it doesn't. */
  let closedAt: number | null = null
  let lastRefusal: { at: number; err: unknown } | null = null
  let refusedCount = 0
  let downloadsRead: { at: number; done: Promise<void> } | null = null
  /** The list has been read (or didn't come): what was made before is known. */
  let primed = false
  let line: Waiter[] = []
  let serving = false
  const pace = createPace(source.busy, { perMinute: timing.perMinute, burst: timing.burst, patienceMs: TURN_PATIENCE_MS })
  /** Links a minute as last found out, and when that was. */
  let learned = { perMinute: timing.perMinute, at: Date.now() }

  /** Links a minute to ask for now. */
  function currentRate(): number {
    return Math.min(timing.perMinute * MOST, learned.perMinute + ((Date.now() - learned.at) / MINUTE_MS) * MORE_EVERY_MINUTE)
  }

  function remember(link: string, res: DebridUnrestricted, at: number): void {
    const key = linkKey(link)
    const have = known.get(key)
    if (have && have.at >= at) return
    known.delete(key)
    known.set(key, { at, res })
    if (known.size > KNOWN_MAX) {
      const oldest = known.keys().next().value
      if (oldest !== undefined) known.delete(oldest)
    }
  }

  function recall(key: string, maxAgeMs: number): DebridUnrestricted | null {
    const hit = known.get(key)
    return hit && Date.now() - hit.at < maxAgeMs ? hit.res : null
  }

  function askedLastMinute(): number {
    const since = Date.now() - MINUTE_MS
    asked = asked.filter((at) => at > since)
    return asked.length
  }

  /** One call to Real-Debrid for this link, shared by everyone who wants it now. `probing`: to see whether a block is over. */
  function ask(key: string, link: string, probing = false): Promise<DebridUnrestricted> {
    const already = inFlight.get(key)
    if (already) return already
    const call = askInTurn(link, probing).finally(() => inFlight.delete(key))
    inFlight.set(key, call)
    return call
  }

  async function askInTurn(link: string, probing: boolean): Promise<DebridUnrestricted> {
    pace.setRate(currentRate())
    await pace.turn()
    // Refused since it began waiting for its turn: this one would be too
    if (closedAt !== null && !probing) throw lastRefusal?.err ?? source.busy()
    asked.push(Date.now())
    let res: DebridUnrestricted
    try {
      res = await source.unrestrict(link)
    } catch (err: unknown) {
      if (source.isBusy(err)) refused(err)
      throw err
    }
    remember(link, res, Date.now())
    if (closedAt !== null) {
      logger.warn('Real-Debrid gives links again', { refusedForMs: Date.now() - closedAt, refusedCalls: refusedCount, waiting: line.length })
      closedAt = null
    }
    return res
  }

  function refused(err: unknown): void {
    lastRefusal = { at: Date.now(), err }
    refusedCount++
    if (closedAt === null) {
      closedAt = Date.now()
      refusedCount = 1
      const was = currentRate()
      learned = { perMinute: Math.max(timing.perMinute * LEAST, was * SLOWER), at: Date.now() }
      logger.warn('Real-Debrid refuses new links', {
        askedLastMinute: askedLastMinute(),
        perMinute: Math.round(was),
        from: Math.round(learned.perMinute),
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  /** The links the account made before. Never rejects. */
  function readDownloads(): Promise<void> {
    if (downloadsRead && Date.now() - downloadsRead.at < DOWNLOADS_FRESH_MS) return downloadsRead.done
    const done = source.downloads().then(
      (rows) => {
        // Oldest first, so the newest are the last to be let go of
        for (const row of [...rows].reverse()) {
          const made = Date.parse(row.generated)
          if (!row.id || !row.link || !row.download || !Number.isFinite(made)) continue
          // Their clock may be ahead of ours: never newer than now
          remember(row.link, { ...row, streamable: /^video\//.test(row.mimeType) ? 1 : 0 }, Math.min(made, Date.now()))
        }
      },
      (err: unknown) => {
        logger.warn('Could not read the links made before', { error: err instanceof Error ? err.message : String(err) })
      }
    )
    downloadsRead = { at: Date.now(), done }
    void done.then(() => (primed = true))
    return done
  }

  /** While the first list is on its way, a link made before may still turn up. */
  async function untilPrimed(): Promise<void> {
    if (primed || !downloadsRead) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([downloadsRead.done, new Promise<void>((resolve) => (timer = setTimeout(resolve, DOWNLOADS_WAIT_MS)))])
    clearTimeout(timer)
  }

  function mayAskAhead(): boolean {
    if (closedAt !== null) return false
    if (lastRefusal && Date.now() - lastRefusal.at < timing.aheadQuietMs) return false
    return askedLastMinute() < timing.aheadPerMinute
  }

  function leave(gone: (w: Waiter) => boolean, settle: (w: Waiter) => void): void {
    const leaving = line.filter(gone)
    line = line.filter((w) => !leaving.includes(w))
    leaving.forEach(settle)
  }

  /** Serve the line: one call at a time until Real-Debrid gives a link, then a few at once. */
  async function serve(): Promise<void> {
    if (serving) return
    serving = true
    try {
      while (line.length > 0) {
        if (closedAt !== null && lastRefusal) {
          const next = Math.min(lastRefusal.at + timing.probeEveryMs, ...line.map((w) => w.deadline))
          const pause = next - Date.now()
          if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause))
        }
        const now = Date.now()
        leave((w) => w.deadline <= now, (w) => w.reject(lastRefusal?.err ?? source.busy()))
        // Someone's deadline came before the next try was due
        if (closedAt !== null && lastRefusal && now < lastRefusal.at + timing.probeEveryMs) continue

        const keys = [...new Set(line.map((w) => w.key))].slice(0, closedAt !== null ? 1 : SERVED_AT_ONCE)
        await Promise.all(
          keys.map(async (key) => {
            const link = line.find((w) => w.key === key)?.link
            if (link === undefined) return
            try {
              const res = recall(key, REUSE_MS) ?? (await ask(key, link, closedAt !== null))
              leave((w) => w.key === key, (w) => w.resolve(res))
            } catch (err: unknown) {
              if (!source.isBusy(err)) return leave((w) => w.key === key, (w) => w.reject(err))
              // To the back: should it be this one file Real-Debrid won't give, the others aren't held up
              line = [...line.filter((w) => w.key !== key), ...line.filter((w) => w.key === key)]
            }
          })
        )
      }
    } finally {
      serving = false
    }
  }

  function waitInLine(key: string, link: string, { patienceMs = 0, signal }: LinkRequest): Promise<DebridUnrestricted> {
    if (patienceMs <= 0 || signal?.aborted) return Promise.reject(lastRefusal?.err ?? source.busy())
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { key, link, deadline: Date.now() + patienceMs, resolve, reject }
      line.push(waiter)
      signal?.addEventListener('abort', () => leave((w) => w === waiter, (w) => w.reject(lastRefusal?.err ?? source.busy())), { once: true })
      void serve()
    })
  }

  /** What `call` comes to, or "busy" once it's too late. The call goes on, for whoever wants it next. */
  function before<T>(deadline: number, call: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(source.busy()), Math.max(0, deadline - Date.now()))
      call.then(resolve, reject).finally(() => clearTimeout(timer))
    })
  }

  async function get(link: string, request: LinkRequest = {}): Promise<DebridUnrestricted> {
    const key = linkKey(link)
    await untilPrimed()
    const made = recall(key, REUSE_MS)
    if (made) return made
    if (request.ahead) {
      const already = inFlight.get(key)
      if (already) return already
      // Not behind those who pressed Play: it would hold up whoever comes after
      const done = mayAskAhead() ? pace.beginAhead() : null
      if (!done) throw new LinkNotAhead()
      return ask(key, link).finally(done)
    }
    const deadline = Date.now() + (request.patienceMs ?? TURN_PATIENCE_MS)
    if (closedAt === null) {
      try {
        return await before(deadline, ask(key, link))
      } catch (err: unknown) {
        if (!source.isBusy(err)) throw err
      }
    }
    await readDownloads()
    const older = recall(key, OLDER_MS)
    if (older) return older
    return waitInLine(key, link, { ...request, patienceMs: request.patienceMs && deadline - Date.now() })
  }

  return {
    get,
    prime: () => {
      if (!downloadsRead) void readDownloads()
    },
    reset: (next = {}) => {
      timing = { ...DEFAULT_TIMING, ...next }
      pace.reset({ perMinute: timing.perMinute, burst: timing.burst })
      learned = { perMinute: timing.perMinute, at: Date.now() }
      known.clear()
      inFlight.clear()
      asked = []
      closedAt = null
      lastRefusal = null
      refusedCount = 0
      downloadsRead = null
      primed = false
      line = []
    },
  }
}
