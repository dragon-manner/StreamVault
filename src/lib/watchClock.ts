import { isFinished } from './playbackPosition'
import type { PlayerPosition } from './playerReport'

/**
 * How far into a film or an episode the viewer is. The player's own word when
 * it gives one; otherwise the time it has been open, on top of where they
 * left off last time — an estimate, so it never calls anything finished.
 */
export interface WatchClock {
  startedAt: number
  /** Where they left off before this sitting (0–1). */
  from: number
  /** Minutes, when known. */
  runtime?: number
  reported: PlayerPosition | null
}

/** Before this there's nothing worth coming back to. */
export const STARTED_S = 30
const ESTIMATE_MAX = 0.9
const FALLBACK_RUNTIME_MIN = { movie: 110, tv: 42 }
/** What a finished one is kept as. */
export const DONE = 0.99

/** The fraction to keep (0–1), or null while it has barely started. Pure. */
export function watchedFraction(clock: WatchClock, kind: 'movie' | 'tv', now: number): number | null {
  const { reported } = clock
  if (reported) {
    if (reported.position < STARTED_S) return null
    return isFinished(reported.position, reported.duration) ? DONE : reported.position / reported.duration
  }
  const seconds = (now - clock.startedAt) / 1000
  if (seconds < STARTED_S) return null
  const runtime = (clock.runtime || FALLBACK_RUNTIME_MIN[kind]) * 60
  return Math.min(ESTIMATE_MAX, Math.max(clock.from, 0) + seconds / runtime)
}
