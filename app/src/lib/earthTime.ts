import type { BeamcubeEvent } from '@/lib/playerReport'

export interface EarthTime {
  /** Seconds. */
  at: number
  duration: number
  paused: boolean
}

/** Between two reports of a film that plays: about a second. More is a jump. */
const PLAYING_STEP_S = 3

/**
 * Where Earth's film is after this message, and whether it's paused: until it
 * plays, it waits for a "play" of its own. `toldPaused`: what it was told a
 * moment ago. A time that was on its way says nothing against that, and the
 * player Earth has for anime never confirms it. Pure.
 */
export function earthTimeAfter(was: EarthTime | null, { event, time, duration }: BeamcubeEvent, toldPaused?: boolean): EarthTime {
  // It says 'play' at 0 while it changes source, however far in the film is
  const at = (event === 'play' ? was?.at : time) ?? was?.at ?? time ?? 0
  const movedOn = event === 'time' && !!was && at > was.at && at - was.at < PLAYING_STEP_S
  const paused = event === 'time' && toldPaused !== undefined ? toldPaused : event === 'pause' || (event !== 'play' && !movedOn && (was?.paused ?? true))
  return { at, duration: duration || was?.duration || 0, paused }
}
