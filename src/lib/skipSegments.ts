/**
 * Skip times — Netflix's "Skip Intro" and "Skip Recap", and the next episode
 * offered as the credits start. The backend asks TheIntroDB and caches it
 * (backend/src/lib/skipSegments.ts, GET /skip-segments); every Premium
 * player reads the same answer: StreamVault's own (PlayerControls) and the
 * TV's (PlayerActivity, through NativePlayback).
 */

/** One stretch of the film, in seconds. `end` null: to the end of the file. */
export interface SkipSegment {
  start: number
  end: number | null
}

export interface SkipSegments {
  intro: SkipSegment[]
  recap: SkipSegment[]
  credits: SkipSegment[]
  /** The next episode's preview, after the credits (anime, mostly). */
  preview: SkipSegment[]
}

export type SkipKind = 'intro' | 'recap'

export interface SkipOffer {
  kind: SkipKind
  /** Where the skip lands, in seconds. */
  to: number
  /** Where the segment starts — the offer's identity, so it's dismissed or skipped once. */
  from: number
}

/** The offer goes once this little of the segment is left. */
const MIN_LEFT_S = 2

/** What to offer to skip at `time` (seconds into the file): the intro or the recap playing now, else null. */
export function skipOffer(segments: SkipSegments | null | undefined, time: number): SkipOffer | null {
  if (!segments) return null
  for (const kind of ['recap', 'intro'] as const) {
    for (const s of segments[kind]) {
      if (s.end === null) continue
      if (time >= s.start && time < s.end - MIN_LEFT_S) return { kind, to: s.end, from: s.start }
    }
  }
  return null
}

/**
 * Where the closing credits start, in seconds — when they're known and look
 * right for this file: in its last quarter (a segment timed on a much longer
 * cut, or a mistake, would end the episode early otherwise).
 */
export function creditsStart(segments: SkipSegments | null | undefined, duration: number): number | null {
  if (!segments || !(duration > 0)) return null
  const starts = [...segments.credits, ...segments.preview].map((s) => s.start).filter((t) => t >= duration * 0.75 && t < duration - 5)
  return starts.length > 0 ? Math.min(...starts) : null
}

export function hasSkipSegments(segments: SkipSegments | null | undefined): boolean {
  return !!segments && (segments.intro.length > 0 || segments.recap.length > 0 || segments.credits.length > 0 || segments.preview.length > 0)
}

export const SKIP_LABEL: Record<SkipKind, string> = { intro: 'Skip Intro', recap: 'Skip Recap' }
