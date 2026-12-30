/**
 * How fast Real-Debrid is asked.
 *
 * It takes 250 calls a minute for the whole account (api.real-debrid.com), and
 * a refused call counts like any other. So a crowd that asks as fast as it
 * likes doesn't get less, it gets nothing: 2,000 simulated viewers in half a minute
 * made 4,582 calls, 4,358 of them refused, and 6% of their films started
 * (2026-12-30, against a stand-in that keeps to those rules).
 *
 * Every call takes its turn here instead. A film nobody has played yet takes
 * five calls one after another, so those half way go before those just
 * beginning (first come, first served at each call had 63 films begun and 15
 * finished in the same time). Media info, which the app can do without, comes
 * last, and work ahead of Play (title pages, POST /debrid/warm) only begins
 * while there's plenty left.
 */

/** What a call is for, most urgent first: finishing a start, beginning one, or neither. */
const LANES = ['finish', 'begin', 'later'] as const
export type PaceLane = (typeof LANES)[number]

export interface PaceTiming {
  /** Calls a minute, in the long run. With `burst` it stays under Real-Debrid's 250. */
  perMinute: number
  /** Calls that can go out at once after a quiet spell. */
  burst: number
  /** The longest a call waits for its turn. */
  patienceMs: number
}

const DEFAULT_TIMING: PaceTiming = { perMinute: 200, burst: 40, patienceMs: 70_000 }

/** Pieces of work ahead of Play going on at once. Each is a handful of calls. */
const AHEAD_AT_ONCE = 3

export interface Pace {
  /** Resolves when the call may go out; rejects with `busy()` when it has waited too long. */
  turn: (lane?: PaceLane) => Promise<void>
  /** Real-Debrid said "slow down": nobody asks for this long. */
  hold: (ms: number) => void
  /** Work ahead of Play may begin: call what's returned when it's done. Null when the calls are needed for films being started. */
  beginAhead: () => (() => void) | null
  /** From now on so many a minute. */
  setRate: (perMinute: number) => void
  /** Tests only. */
  reset: (timing?: Partial<PaceTiming>) => void
}

interface Waiter {
  deadline: number
  go: () => void
  giveUp: () => void
}

export function createPace(busy: () => Error, usual: PaceTiming = DEFAULT_TIMING): Pace {
  let timing = usual
  /** Calls that may go out now. */
  let left = timing.burst
  let countedAt = Date.now()
  let heldUntil = 0
  const waiting: Record<PaceLane, Waiter[]> = { finish: [], begin: [], later: [] }
  let aheadGoingOn = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const perMs = () => timing.perMinute / 60_000
  /** How many calls have to be left for one of this lane to go out: some are kept for films being started. */
  const needs = (lane: PaceLane) => (lane === 'later' ? 1 + timing.burst / 4 : 1)
  const next = () => LANES.find((lane) => waiting[lane].length > 0)

  function count(): number {
    const now = Date.now()
    left = Math.min(timing.burst, left + (now - countedAt) * perMs())
    countedAt = now
    return now
  }

  function letThrough(): void {
    clearTimeout(timer)
    const now = count()
    for (const lane of LANES) {
      // Oldest first, so those who have waited too long are at the front
      while (waiting[lane][0]?.deadline <= now) waiting[lane].shift()?.giveUp()
    }
    if (now >= heldUntil) {
      for (let lane = next(); lane && left >= needs(lane); lane = next()) {
        left--
        waiting[lane].shift()?.go()
      }
    }
    const lane = next()
    if (!lane) return
    const nextTurn = Math.max(heldUntil - now, (needs(lane) - left) / perMs())
    const nextDeadline = Math.min(...LANES.map((l) => waiting[l][0]?.deadline ?? Infinity)) - now
    timer = setTimeout(letThrough, Math.max(1, Math.ceil(Math.min(nextTurn, nextDeadline))))
  }

  return {
    turn: (lane = 'finish') =>
      new Promise((resolve, reject) => {
        waiting[lane].push({ deadline: Date.now() + timing.patienceMs, go: resolve, giveUp: () => reject(busy()) })
        letThrough()
      }),
    hold: (ms) => {
      heldUntil = Math.max(heldUntil, Date.now() + ms)
    },
    beginAhead: () => {
      const now = count()
      if (now < heldUntil || waiting.finish.length + waiting.begin.length > 0 || left < timing.burst / 2 || aheadGoingOn >= AHEAD_AT_ONCE) return null
      aheadGoingOn++
      let done = false
      return () => {
        if (!done) aheadGoingOn--
        done = true
      }
    },
    setRate: (perMinute) => {
      count()
      timing = { ...timing, perMinute }
    },
    reset: (next = {}) => {
      timing = { ...usual, ...next }
      clearTimeout(timer)
      left = timing.burst
      countedAt = Date.now()
      heldUntil = 0
      for (const lane of LANES) waiting[lane] = []
      aheadGoingOn = 0
    },
  }
}
