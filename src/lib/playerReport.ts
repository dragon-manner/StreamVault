/**
 * Where an embedded player says it is. The players that report at all post
 * one of two shapes to the page around them:
 *
 *   PLAYER_EVENT  { event, currentTime, duration, … } as things happen
 *   MEDIA_DATA    their own watch history, by title: { progress: { watched,
 *                 duration }, show_progress: { s1e2: { progress } } }
 *
 * It's another site's message, so nothing in it is taken on trust.
 */

export interface PlayerPosition {
  /** Seconds. */
  position: number
  duration: number
}

/** What's being played, to find it in a player's history. */
export interface PlayingTitle {
  tmdbId: number
  season?: number
  episode?: number
}

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields | null => (value && typeof value === 'object' ? (value as Fields) : null)

function positionOf(position: unknown, duration: unknown): PlayerPosition | null {
  const [p, d] = [Number(position), Number(duration)]
  return position != null && Number.isFinite(p) && Number.isFinite(d) && d > 0 && p >= 0 && p <= d + 5 ? { position: Math.min(p, d), duration: d } : null
}
const progressOf = (value: unknown) => {
  const progress = fields(fields(value)?.progress)
  return progress && positionOf(progress.watched, progress.duration)
}

/** The position in this message, for the title playing — null when it has none, or it's about something else. */
export function readPlayerPosition(message: unknown, playing: PlayingTitle): PlayerPosition | null {
  const { type, data } = fields(message) ?? {}
  const body = fields(data)
  if (!body) return null
  const isShow = playing.season !== undefined && playing.episode !== undefined

  if (type === 'PLAYER_EVENT') {
    const about = (key: string, own: number | undefined) => own === undefined || body[key] == null || Number(body[key]) === own
    if (!about('tmdbId', playing.tmdbId) || (isShow && !(about('season', playing.season) && about('episode', playing.episode)))) return null
    return positionOf(body.currentTime, body.duration)
  }
  if (type === 'MEDIA_DATA') {
    // The history itself, or this title's entry out of it
    const entry = fields(body[String(playing.tmdbId)]) ?? (Number(body.id) === playing.tmdbId ? body : null)
    return isShow ? progressOf(fields(entry?.show_progress)?.[`s${playing.season}e${playing.episode}`]) : progressOf(entry)
  }
  return null
}
