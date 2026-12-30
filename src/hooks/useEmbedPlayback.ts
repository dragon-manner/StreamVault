import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BEAMCUBE_ORIGIN, BEAMCUBE_SERVER_ID, CONFIG, VIDY_SERVER_ID } from '@/lib/config'
import { buildEmbedUrl, fetchBeamcubeCheck } from '@/lib/api'
import { playbackWatcher, readBeamcubeEvent, readPlayerMessage, readPlayerPosition, sendBeamcubeCommand, type PlayerPosition } from '@/lib/playerReport'
import { placeToResume, rememberedItem } from '@/lib/watching'
import { useWatchingAccount } from '@/hooks/useWatching'

/** The frame's page isn't in by now: its server is slow, or gone. */
const PAGE_WITHIN_MS = 7_000
/** Its page is in, and no film: Beamcube gets anime from elsewhere, 16–19 s (measured 2026-12-27). */
const FILM_WITHIN_MS = 20_000
/** Started this close to the place they left is close enough. */
const NEAR_S = 10

interface EmbedPlaying {
  /** False while nothing plays, or Premium does (it has a player of its own). */
  active: boolean
  kind: 'movie' | 'tv'
  id: number
  season: number
  episode: number
  server: string
  /** Minutes, when known. */
  runtime?: number
  frame: HTMLIFrameElement | null
  /** Where it is, by its player's own word. */
  onPosition: (at: PlayerPosition) => void
  /** Its player went on to another episode by itself. */
  onEpisode?: (season: number, episode: number) => void
}

export interface EmbedPlayback {
  /** The frame's address; '' until there's something to play. */
  url: string
  /** For the frame's own `onLoad`. */
  onLoad: () => void
  /** The server's page is in — which says nothing about the film. */
  loaded: boolean
  /** The film moves. */
  started: boolean
  /** It's taking long, or it broke midway: time to offer another server. */
  stalled: boolean
  /** The server says it doesn't have this title (asked before Play). */
  missing: boolean
}

/**
 * An embedded server's player, on the website's title page and in the app:
 * where it starts, whether the film really plays, and where it is.
 *
 * A frame from another site says nothing about its own failures: its `load`
 * only proves the server's page arrived. What the player posts to the page
 * around it is the one sign of a film, so until that comes the viewer is
 * offered another server.
 */
export function useEmbedPlayback(playing: EmbedPlaying): EmbedPlayback {
  const { active, kind, id, season, episode, server } = playing
  const account = useWatchingAccount()
  const now = useRef({ ...playing, account })
  now.current = { ...playing, account }

  const [url, setUrl] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [started, setStarted] = useState(false)
  const [stalled, setStalled] = useState(false)
  const pageIsIn = useRef(() => {})

  useEffect(() => {
    setLoaded(false)
    setStarted(false)
    setStalled(false)
    if (!active) {
      setUrl('')
      return
    }

    // Settled once, as it starts: what's saved while it plays mustn't start it over
    const { runtime } = now.current
    const isVidy = server === VIDY_SERVER_ID
    const from = isVidy || server === BEAMCUBE_SERVER_ID ? placeToResume(rememberedItem(now.current.account, kind, id), kind === 'tv' ? { season, episode } : undefined) : 0
    // TMDB's running time is only near the film's own (26 minutes of anime are 25 to it), and most series
    // have none: once the player says how long it really is, it's sent to the very place
    // (Vidy is told in its address only, and goes there a second into the film: told already, it's left to it.)
    let place = isVidy && runtime ? 0 : from
    const open = (startSeconds?: number) => setUrl(buildEmbedUrl(kind, server, id, { season, episode, startSeconds }))
    open(runtime ? from * runtime * 60 : undefined)

    let hasStarted = playbackWatcher(server)
    let moving = false
    let timer = setTimeout(() => setStalled(true), PAGE_WITHIN_MS)
    pageIsIn.current = () => {
      setLoaded(true)
      if (moving) return
      setStalled(false)
      clearTimeout(timer)
      // A player that never reports would look stalled for good
      if (CONFIG.PROVIDERS_REPORTING_PLAYBACK.includes(server)) timer = setTimeout(() => setStalled(true), FILM_WITHIN_MS)
    }

    const onMessage = (event: MessageEvent) => {
      if (!CONFIG.PLAYER_MESSAGE_ORIGINS.includes(event.origin)) return
      const message = readPlayerMessage(event.data)
      if (!message) return

      const beamcube = event.origin === BEAMCUBE_ORIGIN ? readBeamcubeEvent(message) : null
      if (beamcube?.event === 'error') {
        // Midway too: another server is offered until the film moves on again
        clearTimeout(timer)
        hasStarted = playbackWatcher(server)
        moving = false
        setStarted(false)
        setStalled(true)
        return
      }
      if (beamcube?.event === 'episode') {
        const { season: s, episode: e } = beamcube
        if (kind === 'tv' && s !== undefined && e !== undefined && (s !== season || e !== episode)) now.current.onEpisode?.(s, e)
        return
      }

      const at = readPlayerPosition(message, kind === 'tv' ? { tmdbId: id, season, episode } : { tmdbId: id })
      // Beamcube says 'play' at 0 while it changes source, however far in the film is
      if (at && beamcube?.event !== 'play') {
        const time = Math.floor(place * at.duration)
        const isThere = !place || Math.abs(time - at.position) <= NEAR_S
        place = 0
        if (!isThere) {
          if (isVidy) open(time)
          else sendBeamcubeCommand(now.current.frame, { command: 'seek', time })
          hasStarted = playbackWatcher(server)
          return
        }
        now.current.onPosition(at)
      }

      if (!hasStarted(message)) return
      clearTimeout(timer)
      moving = true
      setStarted(true)
      setStalled(false)
    }
    window.addEventListener('message', onMessage)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('message', onMessage)
    }
  }, [active, kind, id, season, episode, server])

  const isShow = kind === 'tv'
  const asked = server === BEAMCUBE_SERVER_ID
  const { data: check } = useQuery({
    queryKey: ['beamcube-check', kind, id, isShow ? season : 0, isShow ? episode : 0],
    queryFn: () => fetchBeamcubeCheck({ type: kind, id, ...(isShow ? { season, episode } : {}) }),
    enabled: asked,
    // Once: a second answer, midway, has nothing to say about a film that plays
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 0,
  })

  return {
    url,
    onLoad: useCallback(() => pageIsIn.current(), []),
    loaded,
    started,
    stalled,
    // A server that couldn't be asked isn't a no
    missing: asked && check?.available === false && !check.transient,
  }
}
