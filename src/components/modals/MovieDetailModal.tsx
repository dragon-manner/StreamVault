import React, { useEffect, useState, useRef } from 'react'
import { ChevronLeft, Download, Share2, Heart, SkipForward, SkipBack, Check } from 'lucide-react'
import { toast } from 'sonner'
import { Media, MediaMode, CONFIG, BEAMCUBE_ORIGIN, BEAMCUBE_SERVER_ID, DEBRID_SERVER_ID, LEGACY_TORBOX_SERVER_ID, defaultServer, serverOptions } from '@/lib/config'
import type { ReleaseControls } from '@/components/player/DebridPlayerPane'
import { PremiumPane } from '@/components/player/PremiumPane'
import { EmbedBrightness } from '@/components/player/EmbedBrightness'
import { usePlayerBrightness } from '@/hooks/usePlayerBrightness'
import { fetchTVSeasons, fetchBeamcubeCheck, buildEmbedUrl, logRecommendationInteraction, isAdminAuthenticated } from '@/lib/api'
import { useAuth0 } from '@auth0/auth0-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useFavorites } from '@/context/FavoritesContext'
import { useDislikes } from '@/context/DislikesContext'
import { useIsMobile } from '@/hooks/useIsMobile'
import { cn, genreIdsOf } from '@/lib/utils'
import { deriveMediaDisplay } from '@/lib/mediaDisplay'
import { MobileDetailSheet } from './movie-detail/MobileDetailSheet'
// Downloads are magnet links (a torrent app, not Real-Debrid) — see DownloadSheet.
import { DownloadSheet, type DownloadTarget } from '@/components/downloads/DownloadSheet'
import { enterPlaybackFullscreen, exitPlaybackFullscreen } from '@/lib/playbackFullscreen'
import { DetailPanel } from './movie-detail/DetailPanel'
import { MoreLikeThis } from './movie-detail/MoreLikeThis'
import { TrailerDialog } from './TrailerDialog'
import { EpisodeList, NowPlayingHeading, SourcePickers } from './movie-detail/NowPlaying'
import { nowPlayingMeta } from './movie-detail/types'
import { useSeasonEpisodes } from '@/hooks/useSeasonEpisodes'
import { useResumePoint } from '@/hooks/useWatching'
import { useTrailer } from '@/hooks/useTrailer'
import { useFranchiseOf } from '@/lib/franchises'
import { useWatchProgress } from '@/hooks/useWatchProgress'
import { playbackWatcher, readBeamcubeEvent, readPlayerPosition, sendBeamcubeCommand } from '@/lib/playerReport'
import { suggestions } from '@/lib/suggestions'
import { useDebridToken } from '@/hooks/useDebridToken'
import { usePremiumAccess } from '@/hooks/usePremiumAccess'
import { useAudioLanguage } from '@/hooks/useAudioLanguage'
import { prefetchPremiumReleases, type PremiumSearchTarget } from '@/lib/premiumSearch'
import { WARM_AFTER_MS, warmPremiumTitle } from '@/lib/premiumWarm'
import { warmNearestEdge } from '@/lib/debridHost'
import type { PlaybackControls } from './movie-detail/types'
import {
  nextEpisode,
  previousEpisode,
  isFirstEpisode,
  isLastEpisode,
  type EpisodePosition,
} from '@/lib/episodeNavigation'

interface Season {
  season_number: number
  episode_count: number
  name: string
}

interface MovieDetailModalProps {
  media: Media
  mode: MediaMode
  onClose: () => void
  initialSeason?: number
  initialEpisode?: number
  initialServer?: string
  autoPlay?: boolean
}

/**
 * The server to start on. A saved one (Continue Watching) is kept — that's
 * where the viewer's progress is. Anything else starts on Sirius (VidFast),
 * the default, as does a saved id that outlived the provider it named
 * (STREAM_PROVIDER_LIST in config.ts): trusting it left the player blank with
 * no matching dropdown entry.
 *
 * ⚡ Premium (Real-Debrid, once "torbox") is admin-only: a row saved on it
 * resumes there for an admin, and on the default server for anyone else
 * rather than on a notice. It stays in the dropdown, last.
 */
function startingServer(mode: MediaMode, saved?: string): string {
  if (saved === LEGACY_TORBOX_SERVER_ID || saved === DEBRID_SERVER_ID) {
    return isAdminAuthenticated() && (mode === 'movie' || mode === 'tv') ? DEBRID_SERVER_ID : defaultServer(mode)
  }
  return saved && serverOptions(mode).some(({ id }) => id === saved) ? saved : defaultServer(mode)
}

export function MovieDetailModal({
  media: initialMedia,
  mode,
  onClose,
  initialSeason,
  initialEpisode,
  initialServer,
  autoPlay
}: MovieDetailModalProps) {
  // `initialMedia` already comes from Watch.tsx's fetchMediaDetails() call
  // (same append_to_response fields), so there's nothing left to fetch here —
  // this component never has a loading state of its own.
  const [media, setMedia] = useState<Media>(initialMedia)

  const [season, setSeason] = useState(initialSeason || 1)
  const [episode, setEpisode] = useState(initialEpisode || 1)
  const [seasons, setSeasons] = useState<Season[]>([])
  const [currentSeasonEpisodes, setCurrentSeasonEpisodes] = useState(10)

  const [isPlaying, setIsPlaying] = useState(autoPlay || false)
  /** Premium's release picker and download link, reported by the player pane. */
  const [releaseControls, setReleaseControls] = useState<ReleaseControls | null>(null)
  // Picks between two genuinely different pre-play layouts. Only the chosen
  // one is mounted: rendering both and hiding one with CSS would duplicate
  // every control on the screen (two Play buttons, two server pickers).
  const isMobile = useIsMobile()
  const [embedUrl, setEmbedUrl] = useState('')
  const [server, setServer] = useState(() => startingServer(mode, initialServer))
  const [iframeLoaded, setIframeLoaded] = useState(false)
  /** The embed's frame: brightened or dimmed as a whole — its picture is another site's (Premium's controls have their own). */
  const [frameEl, setFrameEl] = useState<HTMLIFrameElement | null>(null)
  const embedBrightness = usePlayerBrightness(server === DEBRID_SERVER_ID ? null : frameEl)
  const [playbackStarted, setPlaybackStarted] = useState(false)
  // Mirrored in a ref so the post-load watchdog can read the latest value
  // without being torn down and restarted on every telemetry message.
  const playbackStartedRef = useRef(false)
  // Judges what the player posts; a new one whenever it has to prove itself again
  const hasStarted = useRef(playbackWatcher())
  const [showStallPrompt, setShowStallPrompt] = useState(false)
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Two server pickers exist and only one is ever mounted (the desktop command
  // centre is gated on !isMobile), so the stall prompt has to reach for
  // whichever is actually there — pointing at the desktop one alone left the
  // "Try another server" button doing nothing on a phone.
  const serverSelectTriggerRef = useRef<HTMLButtonElement>(null)
  const mobileServerSelectTriggerRef = useRef<HTMLButtonElement>(null)
  /**
   * On a phone the player is full screen and the server picker lives on the
   * title page — "Switch server" goes back there with the picker open, and
   * picking one starts playing again.
   */
  const [pickServerOnDetails, setPickServerOnDetails] = useState(false)
  const openServerPicker = () => {
    const trigger = serverSelectTriggerRef.current ?? mobileServerSelectTriggerRef.current
    if (trigger) {
      trigger.click()
      return
    }
    if (isMobile && isPlaying) {
      setPickServerOnDetails(true)
      stopPlaying()
    }
  }
  const [downloadTarget, setDownloadTarget] = useState<DownloadTarget | null>(null)
  /** The title page has scrolled past its artwork — the top bar turns solid. */
  const [scrolled, setScrolled] = useState(false)

  const { isAuthenticated, getAccessTokenSilently } = useAuth0()
  const queryClient = useQueryClient()
  const { toggleFavorite, isFavorited } = useFavorites()
  const { toggleDislike, isDisliked } = useDislikes()
  const [isLiked, setIsLiked] = useState(false)
  const [isCopied, setIsCopied] = useState(false)

  const handleLikeToggle = async () => {
    const newValue = !isLiked
    setIsLiked(newValue)
    if (newValue) {
      const genreIds = genreIdsOf(initialMedia)

      try {
        if (isAuthenticated) {
          const token = await getAccessTokenSilently()
          await logRecommendationInteraction(token, {
            tmdbId: initialMedia.id,
            mediaType: typedMode,
            eventType: 'rate',
            rating: 5,
            genreIds,
          })
        } else {
          await logRecommendationInteraction(null, {
            tmdbId: initialMedia.id,
            mediaType: typedMode,
            eventType: 'rate',
            rating: 5,
            genreIds,
          })
        }
      } catch (err) {
        console.error('Failed to log rate event:', err)
      }
    }
  }

  // Track if we have already logged a watch event for this session/media
  const hasLoggedWatch = useRef(false)

  const typedMode = mode as 'movie' | 'tv'
  const favorited = isFavorited(initialMedia.id, typedMode)
  const disliked = isDisliked(initialMedia.id, typedMode)

  // Where they left this title: the page opens on that episode and its server, and Play says so
  const resume = useResumePoint(initialMedia, typedMode)
  // Ref so updating Continue Watching never reloads the iframe with a new start= param.
  const resumeRef = useRef(resume)
  resumeRef.current = resume
  // Where Beamcube starts what's playing, settled once: details refreshed mid-film mustn't move
  // it. `seekTo` (a fraction) waits for the player to say how long it is, when TMDB doesn't.
  const beamcubeStartRef = useRef<{ of: string; startSeconds?: number; seekTo?: number } | null>(null)
  const [picked, setPicked] = useState(!!(initialSeason || initialEpisode))
  const resumeSeason = resume?.season
  const resumeEpisode = resume?.episode
  useEffect(() => {
    if (picked || isPlaying || !resumeSeason || !resumeEpisode) return
    setSeason(resumeSeason)
    setEpisode(resumeEpisode)
  }, [picked, isPlaying, resumeSeason, resumeEpisode])
  const serverPicked = useRef(!!initialServer)
  const pickServer = (id: string) => {
    serverPicked.current = true
    setServer(id)
  }
  const resumeServer = resume?.server
  useEffect(() => {
    if (resumeServer && !serverPicked.current && !isPlaying) setServer(startingServer(mode, resumeServer))
  }, [resumeServer, isPlaying, mode])

  const trailer = useTrailer(typedMode, initialMedia.id)
  const [trailerOpen, setTrailerOpen] = useState(false)
  const openTrailer = trailer ? () => setTrailerOpen(true) : undefined
  const franchise = useFranchiseOf(initialMedia, typedMode)

  const { report: reportPosition } = useWatchProgress({
    media,
    kind: typedMode,
    season,
    episode,
    seasons,
    episodeCount: currentSeasonEpisodes,
    server,
    runtime: mode === 'tv' ? media.episode_run_time?.[0] : media.runtime,
    isPlaying: isPlaying && (mode === 'movie' || mode === 'tv'),
  })

  /**
   * Share sheet on mobile, clipboard everywhere else. `navigator.share` must be
   * called straight from the tap to keep the user-gesture, so no awaits before it.
   */
  const handleShare = () => {
    const shareTitle = initialMedia.title || initialMedia.name || 'StreamVault'
    const slug = shareTitle
      ? `-${shareTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}`
      : ''
    const url = `${window.location.origin}/watch/${typedMode}/${initialMedia.id}${slug}`

    if (typeof navigator.share === 'function') {
      navigator
        .share({ title: shareTitle, url })
        // AbortError just means the user dismissed the sheet
        .catch(() => {})
      return
    }

    navigator.clipboard.writeText(url)
    setIsCopied(true)
    toast.success('Link copied to clipboard!')
    setTimeout(() => setIsCopied(false), 2000)
  }

  const handlePlayerProgress = React.useCallback(
    (position: number, duration: number) => {
      if (duration > 0) reportPosition({ position, duration })
    },
    [reportPosition]
  )

  const handleClose = () => {
    exitPlaybackFullscreen()
    onClose()
  }

  /**
   * Start playback. A phone hands the whole screen to the player — called
   * straight from the tap, since fullscreen needs the user's gesture.
   */
  const startPlaying = () => {
    if (isMobile) enterPlaybackFullscreen()
    setIsPlaying(true)
  }

  /** Back from the player to the title's details, without leaving the page. */
  const stopPlaying = () => {
    exitPlaybackFullscreen()
    setIsPlaying(false)
  }

  // Leaving the page mid-film shouldn't leave the browser fullscreen
  useEffect(() => () => exitPlaybackFullscreen(), [])

  // Check Beamcube availability and quality through the cached backend route when selected.
  const beamcubeCheckType = mode === 'tv' || (mode === 'documentary' && media.media_type === 'tv') || (mode === 'anime' && media.media_type === 'tv') ? 'tv' : 'movie'
  const { data: beamcubeCheck } = useQuery({
    queryKey: ['beamcube-check', beamcubeCheckType, media.id, beamcubeCheckType === 'tv' ? season : 0, beamcubeCheckType === 'tv' ? episode : 0],
    queryFn: () =>
      fetchBeamcubeCheck({
        type: beamcubeCheckType,
        id: media.id,
        season: beamcubeCheckType === 'tv' ? season : undefined,
        episode: beamcubeCheckType === 'tv' ? episode : undefined,
      }),
    enabled: server === BEAMCUBE_SERVER_ID,
    staleTime: 30 * 60_000,
    retry: 0,
  })
  const beamcubeUnavailable = server === BEAMCUBE_SERVER_ID && beamcubeCheck?.available === false && !beamcubeCheck.transient

  useEffect(() => {
    if (isPlaying) {
      // Real-Debrid plays from a native <video> (see DebridPlayerPane) rather than
      // an embed-provider iframe — it manages its own loading/error state, so
      // none of the iframe stall-detection below applies to it.
      if (server === DEBRID_SERVER_ID) {
        // Back on Altair later, it starts from where they are by then
        beamcubeStartRef.current = null
        setEmbedUrl('')
        setIframeLoaded(false)
        playbackStartedRef.current = false
        setPlaybackStarted(false)
        setShowStallPrompt(false)
        if (stallTimerRef.current) clearTimeout(stallTimerRef.current)
      } else {
        const playingNow = `${media.id}:${season}:${episode}`
        if (server !== BEAMCUBE_SERVER_ID) {
          beamcubeStartRef.current = null
        } else if (beamcubeStartRef.current?.of !== playingNow) {
          beamcubeStartRef.current = { of: playingNow }
          const left = resumeRef.current
          const sameEpisode = left?.season === undefined || (left.season === season && left.episode === episode)
          if (left && sameEpisode && left.progress > 0 && left.progress < 0.95) {
            // TMDB has no running time for most series
            const runtimeMinutes = mode === 'tv' ? media.episode_run_time?.[0] : media.runtime
            if (runtimeMinutes) beamcubeStartRef.current.startSeconds = Math.floor(left.progress * runtimeMinutes * 60)
            else beamcubeStartRef.current.seekTo = left.progress
          }
        }
        const startSeconds = beamcubeStartRef.current?.startSeconds
        const url = buildEmbedUrl(mode, server, media.id, { season, episode, media, startSeconds })
        setEmbedUrl(url)

        // Reset the loading/stall UI for the new server or episode, and start
        // a fresh stall timer — cross-origin iframes never report load errors,
        // so a timeout is the only signal we have that a provider is slow/dead.
        setIframeLoaded(false)
        hasStarted.current = playbackWatcher()
        playbackStartedRef.current = false
        setPlaybackStarted(false)
        setShowStallPrompt(false)
        if (stallTimerRef.current) clearTimeout(stallTimerRef.current)
        stallTimerRef.current = setTimeout(() => {
          setShowStallPrompt(true)
        }, 7_000)
      }

      // Log the watch event once when playback starts
      if (!hasLoggedWatch.current) {
        hasLoggedWatch.current = true

        const logWatch = async () => {
          // Extract genre IDs from the media object (already loaded — zero cost)
          const genreIds = genreIdsOf(media)

          try {
            if (isAuthenticated) {
              const token = await getAccessTokenSilently()
              await logRecommendationInteraction(token, {
                tmdbId: media.id,
                mediaType: typedMode,
                eventType: 'watch',
                selectedServer: server,
                genreIds,
              })
            } else {
              await logRecommendationInteraction(null, {
                tmdbId: media.id,
                mediaType: typedMode,
                eventType: 'watch',
                selectedServer: server,
                genreIds,
              })
            }

            // Bust the React Query recommendations cache so home page
            // shows fresh "Because you watched X" rows immediately on return
            queryClient.invalidateQueries({ queryKey: ['recommendations'] })
          } catch (err) {
            console.error('Failed to log watch event:', err)
          }
        }

        logWatch()
      }
    } else {
      beamcubeStartRef.current = null
    }

    return () => {
      if (stallTimerRef.current) clearTimeout(stallTimerRef.current)
    }
  }, [isPlaying, server, media, mode, season, episode, isAuthenticated, getAccessTokenSilently, typedMode, queryClient])

  // Players post playback telemetry (MEDIA_DATA / PLAYER_EVENT) to the parent
  // window. That is the only evidence a cross-origin iframe gives us that a
  // stream actually started: the iframe's `load` event only proves the
  // provider's page arrived, not that it ever resolved a source. A provider
  // whose source lookup hangs renders its own spinner and posts nothing at all,
  // which is exactly what this listener distinguishes.
  useEffect(() => {
    if (!isPlaying) return

    const onMessage = (event: MessageEvent) => {
      if (!CONFIG.PLAYER_MESSAGE_ORIGINS.includes(event.origin)) return

      let payload: unknown = event.data
      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload)
        } catch {
          return
        }
      }
      if (!payload || typeof payload !== 'object') return

      const beamcubeEvent = event.origin === BEAMCUBE_ORIGIN ? readBeamcubeEvent(payload) : null
      if (beamcubeEvent) {
        if (beamcubeEvent.event === 'error') {
          if (stallTimerRef.current) clearTimeout(stallTimerRef.current)
          // Mid-film too: offered until the film moves on again
          hasStarted.current = playbackWatcher()
          playbackStartedRef.current = false
          setPlaybackStarted(false)
          setShowStallPrompt(true)
          return
        }
        if (beamcubeEvent.event === 'episode') {
          if (
            mode === 'tv' &&
            beamcubeEvent.season !== undefined &&
            beamcubeEvent.episode !== undefined &&
            (beamcubeEvent.season !== season || beamcubeEvent.episode !== episode)
          ) {
            setPicked(true)
            setSeason(beamcubeEvent.season)
            setEpisode(beamcubeEvent.episode)
          }
          return
        }
      }

      // It says where it is: that's what Continue Watching keeps
      const at = readPlayerPosition(payload, mode === 'tv' ? { tmdbId: media.id, season, episode } : { tmdbId: media.id })
      const seekTo = beamcubeEvent && beamcubeStartRef.current?.seekTo
      if (at && seekTo) {
        sendBeamcubeCommand(frameEl, { command: 'seek', time: Math.floor(seekTo * at.duration) })
        beamcubeStartRef.current = { ...beamcubeStartRef.current!, seekTo: undefined }
        hasStarted.current = playbackWatcher()
        return
      }
      // Altair says 'play' at 0 while it changes source, however far in the film is
      if (at && beamcubeEvent?.event !== 'play') reportPosition(at)

      if (!hasStarted.current(payload)) return
      playbackStartedRef.current = true
      setPlaybackStarted(true)
      setShowStallPrompt(false)
      if (stallTimerRef.current) clearTimeout(stallTimerRef.current)
    }

    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [isPlaying, mode, media.id, season, episode, reportPosition, frameEl])

  // Lock body scroll
  useEffect(() => {
    const prev = window.getComputedStyle(document.body).overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])

  useEffect(() => {
    if (mode === 'tv') {
      const timer = setTimeout(() => {
        fetchTVSeasons(initialMedia.id).then((data) => {
          setSeasons(data)
          if (data.length > 0) {
            // Only when there's no such season: the one asked for, or left off in, stands
            const firstSeason = data.find((s) => s.season_number === 1) || data[0]
            setSeason((current) => (data.some((s) => s.season_number === current) ? current : firstSeason.season_number))
          }
        }).catch((err) => {
          console.error('Failed to fetch seasons:', err)
          setSeasons([])
        })
      }, 100)
      return () => clearTimeout(timer)
    }
  }, [initialMedia.id, mode])

  useEffect(() => {
    const currentSeason = seasons.find((s) => s.season_number === season)
    if (currentSeason) setCurrentSeasonEpisodes(currentSeason.episode_count)
  }, [season, seasons])

  // Keep `media` in sync with the `initialMedia` prop when navigating directly
  // between two titles (React Router keeps this component instance mounted
  // across /watch/:mediaType/:idAndSlug param changes — no fetch needed here,
  // Watch.tsx already owns fetching full details via fetchMediaDetails()).
  useEffect(() => {
    setMedia(initialMedia)
  }, [initialMedia])

  const display = deriveMediaDisplay(media, mode)
  const { audioLanguage, audioBase, languageChoices, onAudioLanguageChange } = useAudioLanguage(media, mode === 'tv' ? 'tv' : 'movie')
  const { title, heroImage, posterImage } = display

  // Episode navigation within and across seasons
  const goToEpisode = (target: EpisodePosition | null) => {
    if (!target) return // already at the first/last episode
    setPicked(true)
    setSeason(target.season)
    setEpisode(target.episode)
  }

  const position = { season, episode }
  const handleSkipNext = () =>
    goToEpisode(nextEpisode(position, seasons, currentSeasonEpisodes))
  const handleSkipPrev = () => goToEpisode(previousEpisode(position, seasons))
  const hasNextEpisode = mode === 'tv' && nextEpisode(position, seasons, currentSeasonEpisodes) !== null

  // Disabled states for navigation buttons
  const isAtAbsoluteFirstEpisode = isFirstEpisode(position, seasons)
  const isAtAbsoluteLastEpisode = isLastEpisode(position, seasons, currentSeasonEpisodes)

  // Everything the two detail layouts need to drive playback. Both render the
  // same controls, so they take one group rather than a dozen props each.
  const playbackControls: PlaybackControls = {
    mode,
    season,
    episode,
    seasons,
    episodeCount: currentSeasonEpisodes,
    server,
    onSeasonChange: (s) => {
      setPicked(true)
      setSeason(s)
    },
    onEpisodeChange: (ep) => {
      setPicked(true)
      setEpisode(ep)
    },
    onServerChange: pickServer,
    onPlay: startPlaying,
    resume: resume && (mode !== 'tv' || (resume.season === season && resume.episode === episode)) ? resume : null,
  }

  const imdbId = media.imdb_id ?? media.external_ids?.imdb_id
  const openDownload = (s?: number, ep?: number, episodeName?: string) =>
    setDownloadTarget({
      title,
      year: display.year,
      imdbId,
      tmdbId: media.id,
      mediaType: typedMode,
      season: mode === 'tv' ? s : undefined,
      episode: mode === 'tv' ? ep : undefined,
      label: mode === 'tv' && s !== undefined && ep !== undefined ? [`S${s} · E${ep}`, episodeName].filter(Boolean).join(' · ') : undefined,
    })
  const playEpisode = (s: number, ep: number) => {
    setPicked(true)
    setSeason(s)
    setEpisode(ep)
    startPlaying()
  }

  const nextTarget = mode === 'tv' ? nextEpisode(position, seasons, currentSeasonEpisodes) : null
  const nextLabel = nextTarget ? `S${nextTarget.season} · E${nextTarget.episode}` : undefined

  // ⚡ Premium: find the releases while the viewer is still reading the
  // details, so Play goes straight to starting one — and, a little way into
  // an episode, the next episode's, so "Next episode" does too.
  const getDebridToken = useDebridToken()
  const { premium: canUsePremium } = usePremiumAccess()
  const debridMediaType = mode === 'tv' ? 'tv' : 'movie'
  const prefetch = server !== DEBRID_SERVER_ID || !canUsePremium ? null : !isPlaying ? position : nextTarget
  const runtimeMinutes = mode === 'tv' ? media.episode_run_time?.[0] : media.runtime
  const prefetchSeason = prefetch?.season
  const prefetchEpisode = prefetch?.episode
  useEffect(() => {
    if (prefetchSeason === undefined || prefetchEpisode === undefined) return
    const timer = setTimeout(
      () => {
        // And which of Real-Debrid's servers is nearest (lib/debridHost) — measured once every few hours.
        warmNearestEdge()
        void getDebridToken().then((token) => {
          const target: PremiumSearchTarget = {
            title,
            year: display.year,
            imdbId,
            mediaType: debridMediaType,
            season: prefetchSeason,
            episode: prefetchEpisode,
            audioLang: audioLanguage,
            audioBase,
          }
          prefetchPremiumReleases(target, token)
          // Still on the page a moment later: get the release Play would start ready too (lib/premiumWarm)
          if (!isPlaying) warmTimer = setTimeout(() => void warmPremiumTitle(target, token, runtimeMinutes), WARM_AFTER_MS)
        })
      },
      // Settled on the page (not just passing through a season picker), or well into the episode
      isPlaying ? 30_000 : 250
    )
    let warmTimer: ReturnType<typeof setTimeout> | undefined
    return () => {
      clearTimeout(timer)
      clearTimeout(warmTimer)
    }
  }, [prefetchSeason, prefetchEpisode, isPlaying, title, display.year, imdbId, debridMediaType, getDebridToken, runtimeMinutes, audioLanguage, audioBase])
  // Whole rows: three across on a phone, six (or four) on a desktop
  const moreLikeThis = suggestions(media, isMobile ? 9 : 12)
  /** The desktop title page goes on below the first screen. */
  const hasMoreBelow = mode === 'tv' || moreLikeThis.length > 0
  const isDesktopShow = !isMobile && mode === 'tv'
  // Shares its query with the episode list, so naming the episode is free
  const { data: playingSeasonEpisodes } = useSeasonEpisodes(media.id, season, isPlaying && mode === 'tv')
  const playingEpisodeName = playingSeasonEpisodes?.find((e) => e.episode_number === episode)?.name
  const desktopMetaLine = nowPlayingMeta(
    mode === 'tv',
    season,
    episode,
    playingEpisodeName,
    [display.year, display.durationStr, display.contentRating]
  )
  /** Download what's on screen right now — the film, or the playing episode. */
  const downloadPlaying = () => openDownload(season, episode, playingEpisodeName)

  const episodeStepButton =
    'flex shrink-0 items-center justify-center rounded-lg bg-white/[0.07] text-white transition-colors hover:bg-white/[0.12] disabled:pointer-events-none disabled:opacity-30'

  // --- RENDER ---
  return (
    // Always dark: a title page is a screening room, whatever the site theme.
    // Scoping `dark` here keeps every token below on the dark palette.
    <div className="dark animate-fade fixed inset-0 z-50 overflow-hidden bg-background font-sans text-foreground" data-testid="title-page">
      {/* ── Ambient background (fixed, never scrolls) ── */}
      <div className="pointer-events-none absolute inset-0 z-0 h-full w-full max-md:hidden">
        <picture>
          {/* A 16:9 backdrop cropped to a portrait phone is mostly sky and
              shoulders — the poster is the art that was composed for it.
              Declared as an override so the <img> keeps the backdrop as its
              own src, which is what non-picture-aware consumers read. */}
          <source media="(max-width: 767px)" srcSet={posterImage} />
          <img
            src={heroImage}
            alt=""
            fetchPriority="high"
            decoding="async"
            className={cn(
              // Capped to the top of the screen on mobile: stretching a 2:3
              // poster over a 0.46:1 viewport crops ~45% of its width away
              // and blows the rest up past its own resolution.
              'h-[58svh] w-full object-cover object-top transition-opacity duration-700 md:h-full md:object-center',
              // Only opacity animates; the blur is applied at once (an
              // animated blur repaints the whole screen every frame).
              isPlaying ? 'opacity-[0.14] md:blur-2xl' : 'opacity-100 md:opacity-60'
            )}
          />
        </picture>
        {/* Portrait scrim: art up top, solid background where the sheet sits */}
        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-background/60 to-background md:bg-gradient-to-t md:from-background md:via-background/75 md:to-background/25" />
        <div className="absolute inset-0 bg-gradient-to-r from-background via-background/20 to-transparent opacity-90 max-md:hidden" />
      </div>

      {/* ── Top navigation (non-scrolling) ── */}
      <div
        className={cn(
          'pointer-events-none absolute inset-x-0 top-0 z-[100] flex items-center justify-between px-4 py-4 transition-opacity duration-300 max-md:pt-[calc(1rem+env(safe-area-inset-top,0px))] md:px-10 md:py-6',
          // The takeover player draws its own back control over the video
          isPlaying && 'player-hide-chrome',
          // Over the page's text once the artwork has scrolled away: a solid bar
          !isPlaying && scrolled && 'bg-background/95 pb-2.5 shadow-lg shadow-black/40 backdrop-blur-md md:py-3'
        )}
      >
        <button
          onClick={isPlaying ? stopPlaying : handleClose}
          aria-label={isPlaying ? 'Back to details' : 'Back'}
          className="pointer-events-auto flex h-10 w-10 items-center justify-center gap-1.5 rounded-full bg-black/45 text-sm font-medium text-white/85 transition-colors hover:bg-black/65 hover:text-white md:h-11 md:w-auto md:pl-3 md:pr-4"
        >
          <ChevronLeft className="h-5 w-5" />
          <span className="hidden md:inline">Back</span>
        </button>
        {/* While playing, My List and Share sit under the picture instead */}
        <div className={cn('pointer-events-auto flex gap-2 md:gap-3', isPlaying && 'invisible')}>
          <button
            onClick={(e) => {
              e.stopPropagation()
              toggleFavorite(initialMedia.id, typedMode, genreIdsOf(initialMedia))
            }}
            aria-label={favorited ? 'Remove from favorites' : 'Add to favorites'}
            aria-pressed={favorited}
            className="group flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white/85 transition-colors hover:bg-black/65 hover:text-white tap-scale md:h-11 md:w-11"
          >
            <Heart className={cn('h-5 w-5 transition-colors', favorited ? 'fill-red-500 text-red-500' : 'group-hover:text-red-400')} />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              handleShare()
            }}
            aria-label={isCopied ? 'Link copied' : 'Copy share link'}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white/85 transition-colors hover:bg-black/65 hover:text-white tap-scale md:h-11 md:w-11"
          >
            {isCopied ? <Check className="h-5 w-5 text-emerald-400" /> : <Share2 className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* ══════════════════════════════════════════
          LAYER 1 — PRE-PLAY
          ══════════════════════════════════════════ */}
      {!isPlaying &&
        (isMobile ? (
          /* Mobile — scrollable sheet over the artwork */
          <div
            className="custom-scrollbar absolute inset-0 z-10 overflow-y-auto overscroll-contain"
            onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 180)}
          >
            <MobileDetailSheet
              tvId={media.id}
              display={display}
              playback={{
                ...playbackControls,
                onServerChange: (id) => {
                  pickServer(id)
                  // Came here from the player's "Switch server": play on the new one
                  if (pickServerOnDetails) {
                    setPickServerOnDetails(false)
                    startPlaying()
                  }
                },
              }}
              favorited={favorited}
              onToggleFavorite={() => toggleFavorite(initialMedia.id, typedMode, genreIdsOf(initialMedia))}
              isLiked={isLiked}
              onToggleLike={handleLikeToggle}
              isCopied={isCopied}
              onShare={handleShare}
              onDownload={openDownload}
              onTrailer={openTrailer}
              franchise={franchise}
              onPlayEpisode={playEpisode}
              moreLikeThis={moreLikeThis}
              serverTriggerRef={mobileServerSelectTriggerRef}
              openServerPicker={pickServerOnDetails}
              onServerPickerOpenChange={(open) => {
                if (!open) setPickServerOnDetails(false)
              }}
            />
          </div>
        ) : (
          /* Desktop — the title at the bottom of the first screen, with what
             follows (episodes, similar titles) showing its edge below it */
          <div className="custom-scrollbar absolute inset-0 z-10 overflow-y-auto" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 60)}>
            {/* pt clears the Back / My List bar when a short window makes this scroll */}
            <div className={cn('mx-auto flex w-full max-w-[1500px] flex-col justify-end px-6 pb-12 pt-24 md:px-16 lg:px-24', hasMoreBelow ? 'min-h-[calc(100%-4.5rem)]' : 'min-h-full')}>
              <DetailPanel
                display={display}
                playback={playbackControls}
                isPrePlay
                onDownload={() => openDownload(season, episode)}
                onTrailer={openTrailer}
                franchise={franchise}
                isLiked={isLiked}
                onToggleLike={handleLikeToggle}
                disliked={disliked}
                onToggleDislike={() => toggleDislike(initialMedia.id, typedMode)}
              />
            </div>
            {hasMoreBelow && (
              <div className="bg-gradient-to-b from-transparent to-background to-[14rem]">
                <div className="mx-auto w-full max-w-[1500px] space-y-12 px-6 pb-16 md:px-16 lg:px-24">
                  {mode === 'tv' && (
                    <EpisodeList
                      tvId={media.id}
                      seasons={seasons}
                      season={season}
                      episode={episode}
                      episodeCount={currentSeasonEpisodes}
                      onPick={playEpisode}
                      markCurrent={false}
                      density="comfortable"
                      listClassName="-mx-2.5 grid gap-x-4 gap-y-1 lg:grid-cols-2"
                    />
                  )}
                  <MoreLikeThis
                    kind={typedMode}
                    titles={moreLikeThis}
                    captions
                    gridClassName="grid-cols-4 gap-x-4 gap-y-6 lg:grid-cols-6"
                  />
                </div>
              </div>
            )}
          </div>
        ))}

      {/* ══════════════════════════════════════════
          LAYER 2 — THEATER
          ══════════════════════════════════════════ */}
      {isPlaying && (
        // Theater: black, the picture as big as the window allows (movy-style);
        // the details follow below it for whoever scrolls.
        <div className="custom-scrollbar absolute inset-0 z-10 overflow-y-auto overflow-x-hidden bg-black max-md:overflow-hidden">
          <div className="mx-auto w-full max-w-[2000px] px-4 pb-8 pt-20 max-md:px-0 max-md:pb-0 max-md:pt-0 md:px-8 md:pb-16 md:pt-[4.5rem] xl:px-12">
            {/* Opacity only: a transform here would capture the phone
                player's position:fixed takeover while it ran.

                Desktop, a show: two columns from xl — the picture and what's
                playing on the left, the season's episodes in a column of
                their own on the right. Narrower, one column in that order. */}
            <div
              className={cn(
                'animate-fade grid w-full grid-cols-1 md:gap-x-8 md:gap-y-7',
                isDesktopShow && 'xl:grid-cols-[minmax(0,1fr)_400px]'
              )}
            >
              <div className="player-column flex min-w-0 flex-col md:gap-5 xl:col-start-1 xl:row-start-1">
              {/*
                Video player.

                One player for every viewport — the container is what
                changes (index.css). On md+ it's an inline 16:9 card sized
                to fit the window; on a phone `.player-shell` takes the
                whole screen, upright or turned sideways.
              */}
              <div
                data-own-controls={server === DEBRID_SERVER_ID || undefined}
                className="player-shell relative w-full overflow-hidden bg-black"
              >
                {/* Back bar — phones; the desktop page has its own */}
                <div className="player-chrome-top pointer-events-none z-[110] items-center gap-2 px-2 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top,0px))]">
                  <button
                    onClick={stopPlaying}
                    aria-label="Back to details"
                    className="pointer-events-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors active:bg-white/10"
                  >
                    <ChevronLeft className="h-6 w-6" />
                  </button>
                  <div className="player-chrome-title min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold text-white">{title}</p>
                    {mode === 'tv' && (
                      <p className="truncate text-xs text-white/55">
                        S{season} · E{episode}
                      </p>
                    )}
                  </div>
                  {/* Phones: the player takes the whole screen, so the
                      download sits beside Back instead of under the picture */}
                  {isMobile && (
                    <button
                      onClick={downloadPlaying}
                      aria-label={mode === 'tv' ? `Download S${season} E${episode}` : 'Download'}
                      className="pointer-events-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors active:bg-white/10"
                    >
                      <Download className="h-5 w-5" />
                    </button>
                  )}
                  {isMobile && server !== DEBRID_SERVER_ID && (
                    <div className="pointer-events-auto">
                      <EmbedBrightness
                        brightness={embedBrightness}
                        align="end"
                        buttonClassName="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors active:bg-white/10"
                      />
                    </div>
                  )}
                </div>

                <div className="player-frame">
                  {server === DEBRID_SERVER_ID ? (
                    <PremiumPane
                      title={title}
                      year={display.year}
                      tmdbId={media.id}
                      overview={media.overview || undefined}
                      imdbId={media.imdb_id ?? media.external_ids?.imdb_id}
                      mediaType={mode === 'tv' ? 'tv' : 'movie'}
                      season={mode === 'tv' ? season : undefined}
                      episode={mode === 'tv' ? episode : undefined}
                      onSwitchServer={openServerPicker}
                      onBack={stopPlaying}
                      backdropUrl={heroImage}
                      onProgress={handlePlayerProgress}
                      onNext={hasNextEpisode ? handleSkipNext : undefined}
                      nextLabel={nextLabel}
                      onReleaseControls={setReleaseControls}
                      runtimeMinutes={mode === 'tv' ? media.episode_run_time?.[0] : media.runtime}
                      audioLanguage={audioLanguage}
                      audioBase={audioBase}
                      languageChoices={languageChoices}
                      onAudioLanguageChange={onAudioLanguageChange}
                      episodes={
                        mode === 'tv' ? (
                          <EpisodeList
                            tvId={media.id}
                            seasons={seasons}
                            season={season}
                            episode={episode}
                            episodeCount={currentSeasonEpisodes}
                            onPick={(s, ep) => goToEpisode({ season: s, episode: ep })}
                            listClassName="-mx-2"
                          />
                        ) : undefined
                      }
                    />
                  ) : embedUrl ? (
                    <>
                      <iframe
                        ref={setFrameEl}
                        src={embedUrl}
                        title={`${title} — ${CONFIG.PROVIDER_NAMES[server] ?? 'player'}`}
                        className="absolute inset-0 h-full w-full"
                        // Embed contract lives in CONFIG so both player render
                        // points stay identical. No `sandbox`: these providers
                        // do not play under one.
                        referrerPolicy={CONFIG.PLAYER_IFRAME_REFERRER_POLICY}
                        allow={CONFIG.PLAYER_IFRAME_ALLOW}
                        onLoad={() => {
                          setIframeLoaded(true)
                          setShowStallPrompt(false)
                          if (stallTimerRef.current) clearTimeout(stallTimerRef.current)

                          // The provider's page is up, but it still has to
                          // resolve a source before anything plays — and that
                          // step can hang indefinitely (a blocked/filtered
                          // source-lookup host leaves the player spinning on
                          // its own loading bar). Keep watching for telemetry
                          // so the user still gets an escape hatch instead of
                          // a frozen player. Only for providers that report;
                          // a silent one would look stalled forever.
                          if (!CONFIG.PROVIDERS_REPORTING_PLAYBACK.includes(server)) return
                          stallTimerRef.current = setTimeout(() => {
                            if (!playbackStartedRef.current) setShowStallPrompt(true)
                          }, 15_000)
                        }}
                      />
                      {!iframeLoaded && (
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black">
                          <span className="player-spinner" aria-hidden="true" />
                        </div>
                      )}
                      {(showStallPrompt || beamcubeUnavailable) && !playbackStarted && (
                        <div className="absolute bottom-4 left-1/2 z-20 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-3 rounded-lg bg-black/85 px-4 py-2.5 text-sm text-white/85 shadow-2xl">
                          <span>{beamcubeUnavailable ? 'This server doesn’t have this title.' : 'This server is taking a while…'}</span>
                          <button
                            onClick={openServerPicker}
                            className="shrink-0 font-semibold text-white underline-offset-4 hover:underline"
                          >
                            Try another server
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="flex h-full items-center justify-center">
                      <span className="player-spinner" aria-hidden="true" />
                    </div>
                  )}
                </div>

              </div>

              {/* Desktop: what's playing, and where it's playing from */}
              {!isMobile && (
                <>
                  <NowPlayingHeading
                    title={title}
                    metaLine={desktopMetaLine}
                    favorited={favorited}
                    onToggleFavorite={() => toggleFavorite(initialMedia.id, typedMode, genreIdsOf(initialMedia))}
                    isCopied={isCopied}
                    onShare={handleShare}
                    size="desktop"
                  />
                  <div className="flex flex-wrap items-center gap-2.5">
                    {mode === 'tv' && (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={handleSkipPrev}
                          disabled={isAtAbsoluteFirstEpisode}
                          aria-label="Previous episode"
                          title="Previous episode"
                          className={cn(episodeStepButton, 'h-11 w-11')}
                        >
                          <SkipBack className="h-[18px] w-[18px]" />
                        </button>
                        <button
                          onClick={handleSkipNext}
                          disabled={isAtAbsoluteLastEpisode}
                          aria-label="Next episode"
                          title={nextLabel ? `Next episode · ${nextLabel}` : 'Next episode'}
                          className={cn(episodeStepButton, 'h-11 gap-2 px-4 text-sm font-semibold')}
                        >
                          Next
                          <SkipForward className="h-[18px] w-[18px]" />
                        </button>
                        <div className="mx-1 h-7 w-px bg-white/10" aria-hidden="true" />
                      </div>
                    )}
                    <SourcePickers
                      mode={mode}
                      server={server}
                      onServerChange={pickServer}
                      serverTriggerRef={serverSelectTriggerRef}
                      releaseControls={releaseControls}
                      size="desktop"
                    />
                    <button
                      onClick={downloadPlaying}
                      title={mode === 'tv' ? `Download S${season} · E${episode}` : 'Download'}
                      className={cn(episodeStepButton, 'h-11 gap-2 px-4 text-sm font-semibold')}
                    >
                      <Download className="h-[18px] w-[18px]" aria-hidden="true" />
                      {mode === 'tv' ? `Download S${season}:E${episode}` : 'Download'}
                    </button>
                    {server !== DEBRID_SERVER_ID && (
                      <EmbedBrightness
                        brightness={embedBrightness}
                        withLabel
                        placement="above"
                        buttonClassName={cn(episodeStepButton, 'h-11 gap-2 px-4 text-sm font-semibold')}
                      />
                    )}
                  </div>
                </>
              )}
              </div>

              {/* Desktop, a show: the season's episodes — a column beside the
                  picture from xl, its own scroll so the page stays put */}
              {isDesktopShow && (
                <EpisodeList
                  tvId={media.id}
                  seasons={seasons}
                  season={season}
                  episode={episode}
                  episodeCount={currentSeasonEpisodes}
                  onPick={(s, ep) => goToEpisode({ season: s, episode: ep })}
                  density="comfortable"
                  className="rounded-2xl bg-white/[0.03] p-4 ring-1 ring-inset ring-white/[0.07] xl:sticky xl:top-20 xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:max-h-[calc(100vh-6.5rem)]"
                  listClassName="custom-scrollbar -mx-1.5 grid gap-1 overflow-y-auto px-0 lg:grid-cols-2 xl:min-h-0 xl:flex-1 xl:grid-cols-1"
                />
              )}

              {!isMobile && (
                <div className="border-t border-white/10 pt-8 xl:col-start-1 xl:row-start-2">
                  <DetailPanel
                    display={display}
                    playback={playbackControls}
                    isPrePlay={false}
                    isLiked={isLiked}
                    onToggleLike={handleLikeToggle}
                    disliked={disliked}
                    onToggleDislike={() => toggleDislike(initialMedia.id, typedMode)}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <TrailerDialog trailer={trailer} title={title} open={trailerOpen} onClose={() => setTrailerOpen(false)} />

      <DownloadSheet
        target={downloadTarget}
        onOpenChange={(open) => {
          if (!open) setDownloadTarget(null)
        }}
      />
    </div>
  )
}
