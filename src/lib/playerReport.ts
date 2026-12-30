/**
 * Where an embedded player says it is. The players that report at all post
 * one of three shapes to the page around them:
 *
 *   PLAYER_EVENT  { event, currentTime, duration, … } as things happen
 *   MEDIA_DATA    their own watch history, by title: { progress: { watched,
 *                 duration }, show_progress: { s1e2: { progress } } }
 *   beamcube      { player: 'beamcube', event, season?, episode?, time?, duration? }
 *
 * It's another site's message, so nothing in it is taken on trust.
 */

import { VIDY_SERVER_ID } from './config'

export const BEAMCUBE_ORIGIN = 'https://embed.beamcube.top'

export type BeamcubeEventName = 'ready' | 'play' | 'pause' | 'seeked' | 'ended' | 'time' | 'episode' | 'error'

const BEAMCUBE_EVENTS = new Set<string>(['ready', 'play', 'pause', 'seeked', 'ended', 'time', 'episode', 'error'])
/** The ones that say where the film is. Not 'ready': it's sent for an episode Beamcube doesn't have too, and nothing follows it. */
const BEAMCUBE_POSITION_EVENTS = new Set<BeamcubeEventName>(['play', 'pause', 'seeked', 'ended', 'time'])
/** Seconds the film has to move on before it counts as playing. */
const MOVED_ON_S = 0.5

export interface BeamcubeEvent {
  event: BeamcubeEventName
  season?: number
  episode?: number
  time?: number
  duration?: number
}

export type BeamcubeCommand =
  | { command: 'play' | 'pause' | 'mute' | 'unmute' }
  | { command: 'seek'; time: number }
  | { command: 'volume'; volume: number }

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

/** What a player posted, whether as an object or as JSON — null when it's neither. */
export function readPlayerMessage(data: unknown): object | null {
  let body = data
  if (typeof data === 'string') {
    try {
      body = JSON.parse(data)
    } catch {
      return null
    }
  }
  return fields(body)
}

function finiteNumber(value: unknown): number | undefined {
  if (value == null || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function positionOf(position: unknown, duration: unknown): PlayerPosition | null {
  const [p, d] = [Number(position), Number(duration)]
  return position != null && Number.isFinite(p) && Number.isFinite(d) && d > 0 && p >= 0 && p <= d + 5 ? { position: Math.min(p, d), duration: d } : null
}
const progressOf = (value: unknown) => {
  const progress = fields(fields(value)?.progress)
  return progress && positionOf(progress.watched, progress.duration)
}

/** Parse a Beamcube postMessage payload — null when it isn't one. */
export function readBeamcubeEvent(message: unknown): BeamcubeEvent | null {
  const body = fields(message)
  if (!body || body.player !== 'beamcube') return null
  if (typeof body.event !== 'string' || !BEAMCUBE_EVENTS.has(body.event)) return null

  const out: BeamcubeEvent = { event: body.event as BeamcubeEventName }
  const season = finiteNumber(body.season)
  const episode = finiteNumber(body.episode)
  const time = finiteNumber(body.time)
  const duration = finiteNumber(body.duration)
  if (season !== undefined && Number.isInteger(season) && season >= 0) out.season = season
  if (episode !== undefined && Number.isInteger(episode) && episode >= 1) out.episode = episode
  if (time !== undefined && time >= 0) out.time = time
  if (duration !== undefined && duration >= 0) out.duration = duration
  return out
}

/**
 * Tells, message by message, whether an embedded player has really started.
 *
 * Beamcube says 'play' before it has a picture, and again with each source it
 * tries; told where to start, it gives that time once, picture or not (measured
 * 2026-12-27: 3 Idiots hung after two of the first, an anime episode that
 * couldn't be played sent one of the second). So from Beamcube only a time that
 * moves on counts. One watcher per sitting: a new one once it's sent somewhere,
 * or after an error.
 *
 * Sol (Vidy) posts its watch history every second from the moment its page is
 * in, for a film that doesn't exist too, and 'play' before a picture (measured
 * 2026-12-30): from it, only an event with a time past 0 counts.
 */
export function playbackWatcher(server?: string): (message: unknown) => boolean {
  let from: number | null = null
  return (message) => {
    const beamcube = readBeamcubeEvent(message)
    if (!beamcube) {
      const { type, data } = fields(message) ?? {}
      if (server === VIDY_SERVER_ID) return type === 'PLAYER_EVENT' && Number(fields(data)?.currentTime) > 0
      return type === 'MEDIA_DATA' || type === 'PLAYER_EVENT'
    }
    // A jump isn't the film moving on: it's judged from where it lands
    if (beamcube.event === 'seeked') from = null
    if (beamcube.event !== 'time' || beamcube.time === undefined) return false
    if (from === null || beamcube.time < from) from = beamcube.time
    return beamcube.time - from >= MOVED_ON_S
  }
}

/**
 * What Beamcube doesn't hold itself (anime, mostly) plays in this site's player,
 * in a frame within Beamcube's page. Its time comes through to us, but no
 * command of ours to it (tried 2026-12-28), so those go to that frame as well.
 */
const BEAMCUBE_GUEST_ORIGIN = 'https://cinesrc.st'

/** Send a validated playback command to a Beamcube iframe. */
export function sendBeamcubeCommand(frame: HTMLIFrameElement | null | undefined, command: BeamcubeCommand): void {
  const win = frame?.contentWindow
  if (!win) return
  const send = (own: { command: string; time?: number; volume?: number }, guest: { command: string; args: number[] }) => {
    win.postMessage({ player: 'beamcube', ...own }, BEAMCUBE_ORIGIN)
    for (let i = 0; i < win.length; i++) win[i].postMessage({ type: 'cinesrc:command', ...guest }, BEAMCUBE_GUEST_ORIGIN)
  }
  if (command.command === 'seek') {
    const { time } = command
    if (Number.isFinite(time) && time >= 0) send({ command: 'seek', time }, { command: 'seek', args: [time] })
  } else if (command.command === 'volume') {
    if (!Number.isFinite(command.volume)) return
    const volume = Math.min(1, Math.max(0, command.volume))
    send({ command: 'volume', volume }, { command: 'setVolume', args: [volume] })
  } else {
    send({ command: command.command }, { command: command.command, args: [] })
  }
}

/** The position in this message, for the title playing — null when it has none, or it's about something else. */
export function readPlayerPosition(message: unknown, playing: PlayingTitle): PlayerPosition | null {
  const isShow = playing.season !== undefined && playing.episode !== undefined

  const beamcube = readBeamcubeEvent(message)
  if (beamcube) {
    if (!BEAMCUBE_POSITION_EVENTS.has(beamcube.event)) return null
    if (isShow) {
      if (beamcube.season !== undefined && beamcube.season !== playing.season) return null
      if (beamcube.episode !== undefined && beamcube.episode !== playing.episode) return null
    }
    return positionOf(beamcube.time, beamcube.duration)
  }

  const { type, data } = fields(message) ?? {}
  const body = fields(data)
  if (!body) return null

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
