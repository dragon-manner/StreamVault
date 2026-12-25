import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ActionRow, PaneBackdrop, StatusMessage, TitleLines, primaryAction, secondaryAction } from '@/components/player/PremiumLoading'
import { readResumePosition, saveResumePosition } from '@/lib/playbackPosition'
import { setPlaybackMode } from '@app/native/platform'
import { tmdbImg } from '@app/components/media'
import { saveLibraryWatching } from '@app/lib/watching'
import { PlayerTitleBar, useWindowedDesktop } from '@app/components/shell/PlayerTitleBar'
import { useArtwork } from '@app/library/artwork'
import { episodeLabel, libraryPath, libraryWatchPath } from '@app/library/LibraryCard'
import { LibraryVideo } from '@app/library/LibraryVideo'
import { libraryResumeKey } from '@app/library/resume'
import type { LibraryItem, LibrarySource } from '@app/library/types'
import { useLibraryItem } from './LibraryTitleScreen'

/** A film or episode from the library, in StreamVault's own player. */
export function LibraryPlayerScreen() {
  const { source, itemId, data: item, isPlaceholderData, error, refetch } = useLibraryItem()
  const navigate = useNavigate()
  const windowed = useWindowedDesktop()
  const back = () => ((window.history.state as { idx?: number } | null)?.idx ? navigate(-1) : navigate(source ? libraryPath({ sourceId: source.id, id: itemId }) : '/library', { replace: true }))

  useEffect(() => {
    void setPlaybackMode(true)
    return () => void setPlaybackMode(false)
  }, [])

  const heading = item?.showTitle ?? item?.title ?? 'Loading…'
  const line = item?.showTitle ? [episodeLabel(item), item.title].filter(Boolean).join(' · ') : item?.year ? String(item.year) : undefined
  return (
    <div className="app-player fixed inset-0 z-[300] bg-black">
      {windowed && <PlayerTitleBar title={heading} subtitle={line} onBack={back} />}
      <div data-own-controls data-windowed={windowed || undefined} className="player-shell relative overflow-hidden bg-black">
        <div className="player-frame">
          {source && item && !isPlaceholderData ? (
            <Player key={item.id} item={item} source={source} heading={heading} line={line} onBack={back} />
          ) : (
            <PaneBackdrop onBack={back}>
              {!source || error ? (
                <>
                  <StatusMessage heading={source ? 'Can’t open this' : 'That server isn’t connected'} body={source && error instanceof Error ? error.message : 'Add it again in your Library to watch this.'} />
                  <ActionRow>
                    {source && (
                      <button className={primaryAction} onClick={() => void refetch()}>
                        Try Again
                      </button>
                    )}
                    <button className={secondaryAction} onClick={() => navigate('/library', { replace: true })}>
                      Open Library
                    </button>
                  </ActionRow>
                </>
              ) : (
                <span className="player-spinner" />
              )}
            </PaneBackdrop>
          )}
        </div>
      </div>
    </div>
  )
}

function Player({ item, source, heading, line, onBack }: { item: LibraryItem; source: LibrarySource; heading: string; line?: string; onBack: () => void }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const artwork = useArtwork(item)
  const backdrop = artwork?.backdrop ? tmdbImg(artwork.backdrop, 'w1280') : (item.backdrop ?? null)
  const [gaveUp, setGaveUp] = useState(false)
  const [round, setRound] = useState(0)
  const key = libraryResumeKey(item)
  // Where to start: the server's word (another device may have gone further), else this device's
  const [startAt, setStartAt] = useState(() => item.resumeS ?? readResumePosition(key) ?? 0)
  const position = useRef(startAt)

  const { data: playback, error, refetch } = useQuery({
    queryKey: ['library-playback', source.id, item.id],
    queryFn: () => source.playback(item),
    // A server's streams belong to one sitting
    gcTime: 0,
    staleTime: Infinity,
    retry: 1,
  })
  const { data: episodes } = useQuery({
    queryKey: ['library-episodes', source.id, item.showId],
    queryFn: () => source.episodes(item.showId!),
    enabled: item.kind === 'episode' && !!item.showId,
    staleTime: 15_000,
  })
  const index = episodes?.findIndex((e) => e.id === item.id) ?? -1
  const next = index >= 0 ? episodes?.[index + 1] : undefined
  const playNext = next ? () => navigate(libraryWatchPath(next), { replace: true, state: { item: next } }) : undefined

  // The page and the shelves this leaves for show the new place
  useEffect(
    () => () => {
      for (const name of ['library-item', 'library-episodes', 'library-shelves']) void queryClient.invalidateQueries({ queryKey: [name, source.id] })
    },
    [queryClient, source.id]
  )

  const loading = (message: string) => (
    <PaneBackdrop backdropUrl={backdrop} testId="library-loading">
      <TitleLines title={heading} episodeLine={line} />
      <span className="player-spinner mt-7" aria-hidden="true" />
      <p className="mt-5 text-sm text-white/75" aria-live="polite">
        {message}
      </p>
    </PaneBackdrop>
  )

  if (error || gaveUp)
    return (
      <PaneBackdrop backdropUrl={backdrop} onBack={onBack} testId="library-error">
        <StatusMessage
          heading={gaveUp ? 'This one won’t play' : 'Can’t start this'}
          body={gaveUp ? `${source.name} has no version of it that plays on this device.` : error instanceof Error ? error.message : 'Try again in a moment.'}
        />
        <ActionRow>
          <button
            className={primaryAction}
            onClick={() => {
              setStartAt(position.current)
              setGaveUp(false)
              setRound((n) => n + 1)
              void refetch()
            }}
          >
            Try Again
          </button>
          <button className={secondaryAction} onClick={onBack}>
            Back
          </button>
        </ActionRow>
      </PaneBackdrop>
    )
  if (!playback) return loading('Finding the film…')
  return (
    <LibraryVideo
      key={round}
      playback={playback}
      startAt={startAt}
      loading={loading}
      onPosition={(at, duration) => {
        position.current = at
        saveResumePosition(key, at, duration)
        saveLibraryWatching(item, at, duration)
      }}
      onGiveUp={() => setGaveUp(true)}
      controls={{
        title: heading,
        subtitle: line,
        overview: item.overview,
        onBack,
        onNext: playNext,
        nextLabel: next ? episodeLabel(next) : undefined,
      }}
    />
  )
}
