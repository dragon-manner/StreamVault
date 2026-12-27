import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth0 } from '@auth0/auth0-react'
import { useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, m } from 'framer-motion'
import { ChevronDown, ChevronLeft, ListVideo, Maximize, Minimize, Pause, Play, Server, SkipForward, X, Zap } from 'lucide-react'
import { CONFIG, DEBRID_SERVER_ID, LEGACY_TORBOX_SERVER_ID, type Media } from '@/lib/config'
import { logRecommendationInteraction } from '@/lib/api'
import { deriveMediaDisplay } from '@/lib/mediaDisplay'
import { nextEpisode } from '@/lib/episodeNavigation'
import { cn, genreIdsOf } from '@/lib/utils'
import { usePremiumAccess } from '@/hooks/usePremiumAccess'
import { useDebridToken } from '@/hooks/useDebridToken'
import { useSeasonEpisodes } from '@/hooks/useSeasonEpisodes'
import { useAudioLanguage } from '@/hooks/useAudioLanguage'
import { useEmbedPlayback } from '@/hooks/useEmbedPlayback'
import { useWatchProgress } from '@/hooks/useWatchProgress'
import { formatPlayerTime, MIN_RESUME_S, saveResumePosition, titleResumeKey } from '@/lib/playbackPosition'
import { PremiumPane } from '@/components/player/PremiumPane'
import { EmbedBrightness } from '@/components/player/EmbedBrightness'
import { usePlayerBrightness } from '@/hooks/usePlayerBrightness'
import { desktop, isTv, setPlaybackMode } from '@app/native/platform'
import { getSettings } from '@app/lib/settings'
import { headStartPremium } from '@app/lib/premiumHeadStart'
import { startServer } from '@app/lib/startServer'
import { appDefaultServer, isAppServer, serverName } from '@app/lib/servers'
import { useEarthKeys } from '@app/lib/useEarthKeys'
import { useWindowState } from '@app/lib/hooks'
import { spring } from '@app/lib/motion'
import { parseKind, useSeasons, useTitleDetails, type TitleKind } from '@app/lib/useTitle'
import { ServerList, useServerOptions } from '@app/components/ServerSheet'
import { Sheet } from '@app/components/Sheet'
import { PlayerTitleBar, useWindowedDesktop } from '@app/components/shell/PlayerTitleBar'
import { SegmentedControl } from '@app/components/kit'
import { titlePath, tmdbImg } from '@app/components/media'
import { setNativePlaybackContext } from '@app/native/nativePlayer'

/** How far into an episode on Premium the next one is got ready. */
const NEXT_EPISODE_HEAD_START_MS = 60_000
/** The overlay over an embed fades after this long without a touch. */
const CHROME_HIDE_MS = 4500
/** The full-screen frame may not grab fullscreen itself — the window already is, and our controls must stay on top. */
const IFRAME_ALLOW = CONFIG.PLAYER_IFRAME_ALLOW.split('; ').filter((p) => !p.startsWith('fullscreen')).join('; ')

export function PlayerScreen() {
  const params = useParams()
  const kind = parseKind(params.type)
  const id = Number(params.id)
  const { data: media } = useTitleDetails(kind, id)
  const [search] = useSearchParams()
  const { isLoading: authLoading } = useAuth0()
  const { loading: accessLoading } = usePremiumAccess()
  // No server picked: the start server depends on Premium access, so wait for it rather than open the wrong one
  const deciding = !search.get('server') && (authLoading || accessLoading)
  const navigate = useNavigate()
  const windowed = useWindowedDesktop()
  const leave = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate(kind ? `/title/${kind}/${id}` : '/', { replace: true }))

  // The whole screen, sideways, for as long as the player is open
  useEffect(() => {
    void setPlaybackMode(true)
    return () => void setPlaybackMode(false)
  }, [])

  return (
    <div className="app-player fixed inset-0 z-[300] bg-black">
      {media && kind && !deciding ? (
        <Player media={media} kind={kind} />
      ) : (
        <>
          {windowed && <PlayerTitleBar title="Loading…" onBack={leave} />}
          <div className="flex h-full items-center justify-center">
            <span className="player-spinner" />
          </div>
        </>
      )}
    </div>
  )
}

type Panel = 'servers' | 'episodes'

function Player({ media, kind }: { media: Media; kind: TitleKind }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [search, setSearch] = useSearchParams()
  const { isAuthenticated, getAccessTokenSilently } = useAuth0()
  const { premium, loading: accessLoading } = usePremiumAccess()
  const display = useMemo(() => deriveMediaDisplay(media, kind), [media, kind])
  const { audioLanguage, audioBase, languageChoices, onAudioLanguageChange } = useAudioLanguage(media, kind)
  const { data: seasons = [] } = useSeasons(kind, media.id)
  const options = useServerOptions(kind)

  const season = Number(search.get('s') ?? 1) || 1
  const episode = Number(search.get('e') ?? 1) || 1
  const requested = search.get('server')
  const saved = search.get('saved')
  const server = useMemo(() => {
    if (!requested) return startServer(kind, premium, getSettings(), saved)
    if (requested === DEBRID_SERVER_ID || requested === LEGACY_TORBOX_SERVER_ID) return premium || accessLoading ? DEBRID_SERVER_ID : appDefaultServer()
    return isAppServer(kind, requested) ? requested : appDefaultServer()
  }, [requested, saved, premium, accessLoading, kind])
  const isPremium = server === DEBRID_SERVER_ID

  const setParams = (patch: Record<string, string>) => {
    const next = new URLSearchParams(search)
    Object.entries(patch).forEach(([k, v]) => next.set(k, v))
    setSearch(next, { replace: true })
  }

  const [panel, setPanel] = useState<Panel | null>(null)
  const [stallDismissed, setStallDismissed] = useState(false)
  const [chromeVisible, setChromeVisible] = useState(true)
  /** The bar was used: it stays for a while longer. */
  const [barUsedAt, setBarUsedAt] = useState(0)
  /** The embed's frame — brightened or dimmed as a whole (its picture is another site's) — and its control's panel. */
  const [frameEl, setFrameEl] = useState<HTMLIFrameElement | null>(null)
  const [brightnessOpen, setBrightnessOpen] = useState(false)
  /** Servers that didn't start for this title this time — the list says so, "try next" skips them. */
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  const windowState = useWindowState()
  /**
   * Desktop, in a window (not full screen): the player sits under a title bar
   * of its own, never under one laid over it. An embed's frame keeps every
   * mouse move to itself, and Premium's controls aren't there while it looks
   * for a file or has none — either way the window was left with nothing to
   * drag, minimize or close it by (on Windows, nothing at all).
   */
  const windowed = useWindowedDesktop()

  const episodeCount = seasons.find((s) => s.season_number === season)?.episode_count ?? 99
  const next = kind === 'tv' ? nextEpisode({ season, episode }, seasons, episodeCount) : null
  // The season's episodes: what this one is about (the paused film's "You're watching"), and the TV player's list
  const { data: seasonEpisodes } = useSeasonEpisodes(media.id, season, kind === 'tv')
  const playingEpisode = seasonEpisodes?.find((ep) => ep.episode_number === episode)
  const overview = (kind === 'tv' ? playingEpisode?.overview : undefined) || media.overview || undefined
  const goTo = (s: number, e: number) => setParams({ s: String(s), e: String(e) })
  const imdbId = media.imdb_id ?? media.external_ids?.imdb_id

  // Binge-watching: a minute into an episode on Premium, the next one is got
  // ready, so it starts at once when this one ends (lib/premiumHeadStart)
  const getDebridToken = useDebridToken()
  const nextSeason = next?.season
  const nextEpisodeNumber = next?.episode
  useEffect(() => {
    if (!isPremium || nextSeason === undefined || nextEpisodeNumber === undefined) return
    const timer = setTimeout(
      () => headStartPremium(queryClient, { kind: 'tv', id: media.id, season: nextSeason, episode: nextEpisodeNumber }, getDebridToken),
      NEXT_EPISODE_HEAD_START_MS
    )
    return () => clearTimeout(timer)
  }, [isPremium, nextSeason, nextEpisodeNumber, media.id, queryClient, getDebridToken])

  const switchServer = (id: string, markFailed = false) => {
    if (markFailed) setFailed((prev) => new Set(prev).add(server))
    setParams({ server: id })
    setPanel(null)
    setChromeVisible(true)
  }
  const usable = options.filter((o) => !o.locked)
  const position = usable.findIndex((o) => o.id === server)
  const nextServer =
    usable.find((o, i) => i > position && !failed.has(o.id)) ?? usable.find((o) => o.id !== server && !failed.has(o.id)) ?? null

  // What Android's player (TV) saves against if the page is rebuilt while it plays (app/src/native/nativePlayer.ts)
  useEffect(() => {
    if (!isTv) return
    setNativePlaybackContext({
      returnTo: titlePath(media, kind),
      item: { tmdbId: media.id, mediaType: kind, season: kind === 'tv' ? season : undefined, episode: kind === 'tv' ? episode : undefined, server },
    })
    return () => setNativePlaybackContext(null)
  }, [media, kind, season, episode, server])

  // ── Where they are: kept as on the website, by either server's own word ────
  const runtime = kind === 'tv' ? media.episode_run_time?.[0] : media.runtime
  const { report } = useWatchProgress({ media, kind, season, episode, seasons, episodeCount, server, runtime, isPlaying: true })
  const sharedPlace = useRef('')
  const embed = useEmbedPlayback({
    active: !isPremium,
    kind,
    id: media.id,
    season,
    episode,
    server,
    runtime,
    frame: frameEl,
    onPosition: (at) => {
      report(at)
      // Premium goes on from here too
      const key = titleResumeKey({ imdbId, title: display.title, year: display.year }, ...(kind === 'tv' ? [season, episode] : []))
      // The first half minute says nothing yet; once past it, going back to the top counts too
      if (at.position < MIN_RESUME_S && sharedPlace.current !== key) return
      sharedPlace.current = key
      saveResumePosition(key, at.position, at.duration)
    },
    onEpisode: goTo,
  })

  // One "watched" signal per visit, for CineMatch
  const loggedWatch = useRef(false)
  useEffect(() => {
    if (loggedWatch.current) return
    loggedWatch.current = true
    void (async () => {
      try {
        const token = isAuthenticated ? await getAccessTokenSilently() : null
        await logRecommendationInteraction(token, { tmdbId: media.id, mediaType: kind, eventType: 'watch', selectedServer: server, genreIds: genreIdsOf(media) })
        void queryClient.invalidateQueries({ queryKey: ['recommendations'] })
      } catch {
        /* non-critical */
      }
    })()
  }, [isAuthenticated, getAccessTokenSilently, media, kind, server, queryClient])

  // It didn't start, or broke midway: the other server is offered, until the film moves or they've said no
  useEffect(() => setStallDismissed(false), [embed.url, embed.started])
  const showStall = !isPremium && (embed.stalled || embed.missing) && !embed.started && !stallDismissed && !panel
  const stallRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isTv && showStall) stallRef.current?.querySelector('button')?.focus()
  }, [showStall])

  // Brightness for the embeds — owned here, past the bar that hides itself (Premium's controls have their own)
  const embedBrightness = usePlayerBrightness(isPremium ? null : frameEl)

  // The overlay fades after a few seconds of nothing; the handle at the top always brings it back
  useEffect(() => {
    if (windowed || !chromeVisible || panel || showStall || brightnessOpen) return
    const timer = setTimeout(() => setChromeVisible(false), CHROME_HIDE_MS)
    return () => clearTimeout(timer)
  }, [windowed, chromeVisible, barUsedAt, panel, showStall, brightnessOpen, season, episode, server])
  // Full screen starts with the overlay showing, so the way back out is in sight
  useEffect(() => {
    if (!windowed) setChromeVisible(true)
  }, [windowed])

  // Escape (a key, or the Linux shell forwarding it out of the embed's frame): close the panel, else show the controls
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || panel) return
      setChromeVisible(true)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [panel])

  const wakeBar = () => {
    setChromeVisible(true)
    setBarUsedAt(Date.now())
  }
  const earthTime = useEarthKeys(isPremium ? null : frameEl, !panel)

  const close = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate(`/title/${kind}/${media.id}`, { replace: true }))
  const subtitle = kind === 'tv' ? `S${season} · E${episode}` : display.year
  const openPanel = (p: Panel) => {
    setPanel(p)
    setChromeVisible(true)
  }

  const episodesList =
    kind === 'tv' ? (
      <EpisodePicker
        media={media}
        seasons={seasons}
        season={season}
        episode={episode}
        onPick={(s, e) => {
          goTo(s, e)
          setPanel(null)
        }}
      />
    ) : undefined

  const serverButton = (compact = false) => (
    <m.button
      whileTap={{ scale: 0.94 }}
      onClick={() => openPanel('servers')}
      data-tv-initial={!isPremium || undefined}
      className={cn(
        'glass-button flex shrink-0 items-center gap-2 rounded-full font-semibold text-white transition-colors hover:bg-white/25',
        compact ? 'h-8 pl-1 pr-2.5 text-[13px]' : 'h-10 pl-1.5 pr-3 text-[14px]'
      )}
    >
      <span className={cn('flex items-center justify-center rounded-full', compact ? 'h-6 w-6' : 'h-7 w-7', isPremium ? 'bg-ios-yellow text-black' : 'bg-white/20')}>
        {isPremium ? <Zap className="h-3.5 w-3.5 fill-current" /> : <Server className="h-3.5 w-3.5" />}
      </span>
      <span className="hidden sm:inline">Server:</span> {serverName(server)}
      <ChevronDown className={cn('h-4 w-4 opacity-60', compact && 'hidden sm:block')} strokeWidth={2.4} />
    </m.button>
  )

  return (
    <>
      {/* Desktop, in a window: the title bar, on either server — Premium's own controls hide their back and title under it (app.css) */}
      {windowed && (
        <PlayerTitleBar title={display.title} subtitle={subtitle} onBack={close}>
          {serverButton(true)}
          {/* Premium's controls carry their own episodes, next and brightness */}
          {!isPremium && (
            <>
              {kind === 'tv' && (
                <BarButton compact onClick={() => openPanel('episodes')} label={subtitle ?? 'Episodes'}>
                  <ListVideo className="h-4 w-4" />
                </BarButton>
              )}
              {next && (
                <BarButton compact className="hidden sm:flex" onClick={() => goTo(next.season, next.episode)} label="Next">
                  <SkipForward className="h-4 w-4" />
                </BarButton>
              )}
              <div className="hidden sm:block">
                <EmbedBrightness
                  brightness={embedBrightness}
                  onOpenChange={setBrightnessOpen}
                  align="end"
                  buttonClassName="glass-button flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white transition-colors hover:bg-white/25"
                />
              </div>
            </>
          )}
        </PlayerTitleBar>
      )}

      <div data-own-controls={isPremium || undefined} data-windowed={windowed || undefined} className="player-shell relative overflow-hidden bg-black">
        <div className="player-frame">
          {isPremium ? (
            <PremiumPane
              key={`${season}:${episode}`}
              title={display.title}
              year={display.year}
              tmdbId={media.id}
              overview={overview}
              imdbId={imdbId}
              mediaType={kind}
              season={kind === 'tv' ? season : undefined}
              episode={kind === 'tv' ? episode : undefined}
              onSwitchServer={() => openPanel('servers')}
              otherServer={nextServer ? { name: nextServer.name, onSelect: () => switchServer(nextServer.id, true) } : undefined}
              onBack={close}
              backdropUrl={tmdbImg(media.backdrop_path, 'w1280')}
              onProgress={(position, duration) => report({ position, duration })}
              onNext={next ? () => goTo(next.season, next.episode) : undefined}
              nextLabel={next ? `S${next.season} · E${next.episode}` : undefined}
              episodes={episodesList}
              episodeList={
                kind === 'tv' && seasonEpisodes
                  ? seasonEpisodes.map((ep) => ({ season, episode: ep.episode_number, name: ep.name, runtime: ep.runtime ?? 0 }))
                  : undefined
              }
              onPickEpisode={goTo}
              topActions={windowed ? undefined : serverButton()}
              runtimeMinutes={runtime}
              audioLanguage={audioLanguage}
              audioBase={audioBase}
              languageChoices={languageChoices}
              onAudioLanguageChange={onAudioLanguageChange}
            />
          ) : (
            <>
              {embed.url && (
                <iframe
                  key={embed.url}
                  ref={setFrameEl}
                  src={embed.url}
                  title={`${display.title} — ${serverName(server)}`}
                  className="absolute inset-0 h-full w-full border-0"
                  referrerPolicy={CONFIG.PLAYER_IFRAME_REFERRER_POLICY}
                  allow={IFRAME_ALLOW}
                  // A remote does nothing in there: the app tells the player what to do (useEarthKeys)
                  tabIndex={isTv ? -1 : undefined}
                  onLoad={embed.onLoad}
                />
              )}
              <AnimatePresence>
                {!embed.loaded && (
                  <m.div
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.5 }}
                    className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-5 bg-black"
                  >
                    <img src={tmdbImg(media.backdrop_path, 'w1280')} alt="" className="absolute inset-0 h-full w-full object-cover opacity-25 blur-sm" />
                    <span className="player-spinner relative" aria-hidden="true" />
                    <p className="relative text-[13px] font-semibold text-white/70">Connecting to {serverName(server)}…</p>
                  </m.div>
                )}
              </AnimatePresence>
            </>
          )}
        </div>
      </div>

      {/* Our overlay — embeds only, and in a desktop window the title bar above stands in for it; the Premium player draws its own and carries our server button */}
      {!isPremium && (
        <>
          <AnimatePresence>
            {chromeVisible && !windowed && (
              <m.div
                key="bar"
                initial={{ opacity: 0, y: -24 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -24 }}
                transition={spring}
                data-tv-quiet
                className="pointer-events-none absolute inset-x-0 top-0 z-[310] flex items-center gap-2 bg-gradient-to-b from-black/90 via-black/55 to-transparent pb-12 pl-[max(var(--sal),12px)] pr-[max(var(--sar),12px)] pt-[max(var(--sat),10px)] [&_button]:pointer-events-auto"
                onPointerDown={wakeBar}
                onMouseMove={wakeBar}
                onFocus={wakeBar}
              >
                {/* Everything on the left: embeds keep their own quality/subtitle buttons in the top-right corner */}
                <button onClick={close} aria-label="Back" className="glass-button press flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white">
                  <ChevronLeft className="-ml-0.5 h-[22px] w-[22px]" strokeWidth={2.4} />
                </button>
                {/* No title here — the embeds print their own just below, and two overlapped */}
                <div className="flex shrink-0 items-center gap-1.5">
                  {serverButton()}
                  {kind === 'tv' && (
                    <BarButton onClick={() => openPanel('episodes')} label={subtitle ?? 'Episodes'}>
                      <ListVideo className="h-[18px] w-[18px]" />
                    </BarButton>
                  )}
                  {next && (
                    <BarButton onClick={() => goTo(next.season, next.episode)} label="Next">
                      <SkipForward className="h-[18px] w-[18px]" />
                    </BarButton>
                  )}
                  <EmbedBrightness
                    brightness={embedBrightness}
                    onOpenChange={setBrightnessOpen}
                    buttonClassName="glass-button flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-[14px] font-semibold text-white transition-colors hover:bg-white/25"
                  />
                  {desktop && (
                    <BarButton onClick={() => void desktop!.setFullscreen(!windowState.fullscreen)} label={windowState.fullscreen ? 'Exit full screen (Esc)' : 'Full screen (F11)'} iconOnly>
                      {windowState.fullscreen ? <Minimize className="h-[18px] w-[18px]" /> : <Maximize className="h-[18px] w-[18px]" />}
                    </BarButton>
                  )}
                </div>
              </m.div>
            )}
          </AnimatePresence>

          {/* While the bar is away: a handle at the top that always brings it back (a mouse only has to touch the strip) */}
          {!chromeVisible && !windowed && (
            <div data-tv-quiet className="absolute left-1/2 top-0 z-[311] flex h-11 w-[min(36%,420px)] -translate-x-1/2 justify-center" onMouseEnter={() => setChromeVisible(true)} onClick={() => setChromeVisible(true)}>
              <m.button
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={spring}
                onClick={(e) => {
                  e.stopPropagation()
                  openPanel('servers')
                }}
                aria-label={`Server: ${serverName(server)} — change`}
                className="glass-button mt-[max(var(--sat),6px)] flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold text-white/80 transition-colors hover:text-white"
              >
                <Server className="h-3 w-3" />
                {serverName(server)}
                <ChevronDown className="h-3 w-3" />
              </m.button>
            </div>
          )}

          {/* By remote or keyboard: where it's skipping to, or paused at */}
          {earthTime && (
            <div
              role="status"
              className="material-float pointer-events-none absolute inset-x-0 bottom-[15%] z-[309] mx-auto flex w-[min(560px,calc(100%-3rem))] items-center gap-4 rounded-full px-5 py-3 text-[15px] font-semibold tabular-nums text-white"
            >
              {earthTime.paused ? <Pause className="h-5 w-5 shrink-0 fill-current" aria-label="Paused" /> : <Play className="h-5 w-5 shrink-0 fill-current" aria-hidden="true" />}
              <span>{formatPlayerTime(earthTime.at)}</span>
              <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
                <span className="block h-full rounded-full bg-tint" style={{ width: `${(earthTime.at / earthTime.duration) * 100}%` }} />
              </span>
              <span className="text-white/60">{formatPlayerTime(earthTime.duration)}</span>
            </div>
          )}

          {/* Not starting? One tap to the next server */}
          <AnimatePresence>
            {showStall && (
              <m.div
                ref={stallRef}
                initial={{ opacity: 0, y: -16, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -16, scale: 0.95 }}
                transition={spring}
                className={cn(
                  'absolute inset-x-0 z-[312] mx-auto w-[min(460px,calc(100%-2rem))]',
                  windowed ? 'top-[calc(var(--pbar-h)+12px)]' : 'top-[calc(max(var(--sat),10px)+64px)]'
                )}
              >
                <div className="material-float flex items-center gap-3 rounded-[22px] p-2.5 pl-4">
                  <div className="min-w-0 flex-1">
                    <p className="t-subhead font-semibold text-white">
                      {serverName(server)} {embed.missing ? `doesn’t have this ${kind === 'tv' ? 'episode' : 'film'}` : 'isn’t starting'}
                    </p>
                    <p className="t-footnote text-label-2">{embed.missing ? 'Premium may have it.' : 'Servers come and go — another usually works.'}</p>
                  </div>
                  {nextServer && (
                    <m.button
                      whileTap={{ scale: 0.94 }}
                      onClick={() => switchServer(nextServer.id, true)}
                      className="flex h-[30px] shrink-0 items-center gap-1.5 rounded-full bg-tint px-3.5 text-[14px] font-semibold text-white"
                    >
                      Try {nextServer.name} <SkipForward className="h-3.5 w-3.5" />
                    </m.button>
                  )}
                  <button onClick={() => openPanel('servers')} className="shrink-0 rounded-full px-2 py-2 text-[14px] font-medium text-tint">
                    All
                  </button>
                  <button onClick={() => setStallDismissed(true)} aria-label="Dismiss" className="-ml-1 shrink-0 rounded-full p-1.5 text-white/45 hover:text-white">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </m.div>
            )}
          </AnimatePresence>
        </>
      )}

      <Sheet
        side="right"
        open={!!panel}
        onOpenChange={(open) => !open && setPanel(null)}
        title={panel === 'episodes' ? 'Episodes' : 'Servers'}
        description={panel === 'episodes' ? display.title : 'If one doesn’t play, try the next.'}
      >
        {kind === 'tv' && panel && (
          <SegmentedControl
            options={[
              { id: 'servers' as const, label: 'Servers' },
              { id: 'episodes' as const, label: 'Episodes' },
            ]}
            value={panel}
            onChange={setPanel}
            layoutId="player-panel-tab"
            className="mb-4"
          />
        )}
        {panel === 'episodes' ? episodesList : <ServerList kind={kind} server={server} failed={failed} onPick={(id) => switchServer(id)} onLocked={() => setPanel(null)} />}
      </Sheet>
    </>
  )
}

function BarButton({
  onClick,
  label,
  children,
  iconOnly,
  compact,
  className,
}: {
  onClick: () => void
  label: string
  children: React.ReactNode
  iconOnly?: boolean
  /** The desktop window's title bar: a size smaller. */
  compact?: boolean
  className?: string
}) {
  return (
    <m.button
      whileTap={{ scale: 0.92 }}
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        'glass-button flex shrink-0 items-center gap-1.5 rounded-full font-semibold text-white transition-colors hover:bg-white/25',
        compact ? 'h-8 text-[13px]' : 'h-10 text-[14px]',
        iconOnly ? (compact ? 'w-8 justify-center' : 'w-10 justify-center') : compact ? 'px-2.5' : 'px-3',
        className
      )}
    >
      {children}
      {!iconOnly && <span className="hidden md:inline">{label}</span>}
    </m.button>
  )
}

function EpisodePicker({
  media,
  seasons,
  season,
  episode,
  onPick,
}: {
  media: Media
  seasons: { season_number: number; episode_count: number; name: string }[]
  season: number
  episode: number
  onPick: (season: number, episode: number) => void
}) {
  const [shownSeason, setShownSeason] = useState(season)
  const { data: episodes } = useSeasonEpisodes(media.id, shownSeason, true)
  return (
    <div>
      {seasons.length > 1 && (
        <div className="no-scrollbar mb-3 flex gap-1.5 overflow-x-auto">
          {seasons.map((s) => (
            <button
              key={s.season_number}
              onClick={() => setShownSeason(s.season_number)}
              className={`h-[30px] shrink-0 rounded-full px-3 text-[13px] font-semibold transition-colors ${s.season_number === shownSeason ? 'bg-white text-black' : 'bg-fill text-white/85 hover:bg-white/15'}`}
            >
              S{s.season_number}
            </button>
          ))}
        </div>
      )}
      <ul className="flex flex-col gap-0.5">
        {episodes?.map((ep) => {
          const current = shownSeason === season && ep.episode_number === episode
          return (
            <li key={ep.episode_number}>
              <button
                onClick={() => onPick(shownSeason, ep.episode_number)}
                className={`flex w-full items-center gap-3 rounded-[12px] p-2 text-left transition-colors ${current ? 'bg-white/[0.08]' : 'hover:bg-white/5 active:bg-white/5'}`}
              >
                <img src={tmdbImg(ep.still_path || media.backdrop_path, 'w300')} alt="" loading="lazy" className="aspect-video w-24 shrink-0 rounded-[6px] object-cover" />
                <span className="min-w-0 flex-1">
                  <span className="t-footnote line-clamp-2 font-semibold text-white">
                    {ep.episode_number}. {ep.name}
                  </span>
                  <span className="t-caption text-label-2">
                    {current ? <span className="text-tint">Now playing</span> : ep.runtime ? `${ep.runtime} min` : null}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
