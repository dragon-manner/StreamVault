import { useMemo, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { m } from 'framer-motion'
import { Check, CircleAlert, Play, Star } from 'lucide-react'
import { cn } from '@/lib/utils'
import { formatPlayerTime, readResumePosition } from '@/lib/playbackPosition'
import { FadeImg, backdropSrcSet, tmdbImg } from '@app/components/media'
import { Button, ButtonLink, EmptyState, NavBar } from '@app/components/kit'
import { EASE_OUT, spring } from '@app/lib/motion'
import { useArtwork } from '@app/library/artwork'
import { sourceById } from '@app/library/connections'
import { libraryResumeKey } from '@app/library/resume'
import { episodeLabel, libraryWatchPath } from '@app/library/LibraryCard'
import type { LibraryItem, LibrarySource } from '@app/library/types'

export function useLibraryItem() {
  const { source: sourceId = '', id = '' } = useParams()
  const source = sourceById(decodeURIComponent(sourceId))
  const itemId = decodeURIComponent(id)
  // The card that opened this: shown at once, while the full facts load
  const preview = (useLocation().state as { item?: LibraryItem } | null)?.item
  const query = useQuery<LibraryItem>({
    queryKey: ['library-item', sourceId, itemId],
    queryFn: () => source!.item(itemId),
    enabled: !!source && !!itemId,
    placeholderData: preview?.id === itemId ? preview : undefined,
    staleTime: 15_000,
    refetchOnMount: true,
    retry: 1,
  })
  return { source, itemId, ...query }
}

/** "1h 32m" */
function runtime(seconds: number | undefined): string {
  if (!seconds) return ''
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`
}

export function LibraryTitleScreen() {
  const { source, data: item, error, refetch } = useLibraryItem()
  if (!source || (error && !item))
    return (
      <div className="pb-tabbar pt-page">
        <NavBar title="" back backTo="/library" />
        <EmptyState
          icon={<CircleAlert />}
          title={source ? 'Can’t open this' : 'That server isn’t connected'}
          text={source ? (error instanceof Error ? error.message : 'Try again in a moment.') : 'Add it again in your Library to watch this.'}
          action={source ? <Button variant="tinted" onClick={() => void refetch()}>Try Again</Button> : <ButtonLink to="/library" variant="tinted">Open Library</ButtonLink>}
        />
      </div>
    )
  if (!item)
    return (
      <div>
        <NavBar title="" back backTo="/library" />
        <div className="skeleton h-[60vh] w-full" />
      </div>
    )
  return <Body key={item.id} item={item} source={source} />
}

function Body({ item, source }: { item: LibraryItem; source: LibrarySource }) {
  const artwork = useArtwork(item)
  const [expanded, setExpanded] = useState(false)
  const { data: episodes, isPending } = useQuery({ queryKey: ['library-episodes', source.id, item.id], queryFn: () => source.episodes(item.id), enabled: item.kind === 'show', staleTime: 15_000, refetchOnMount: true, retry: 1 })
  // A show plays the episode half watched, else the first one not seen
  const upNext = useMemo(() => episodes?.find((e) => (e.resumeS ?? 0) > 0) ?? episodes?.find((e) => !e.watched && (e.season ?? 1) > 0) ?? episodes?.[0], [episodes])
  const playing = item.kind === 'show' ? upNext : item
  const resumeAt = playing ? (playing.resumeS ?? readResumePosition(libraryResumeKey(playing))) : null
  const overview = item.overview ?? artwork?.overview
  // The Archive's own still is too small to stand as a poster
  const poster = artwork?.poster ? tmdbImg(artwork.poster, 'w500') : item.source === 'archive' ? undefined : item.poster
  const meta = [item.kind === 'episode' && episodeLabel(item), item.year, runtime(item.runtimeS), item.genres?.slice(0, 2).join(', '), item.license].filter(Boolean)

  return (
    <div className="pb-tabbar">
      <NavBar title={item.title} back backTo="/library" threshold={280} />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[62vh] overflow-hidden lg:h-[80vh]">
        {artwork?.backdrop ? (
          <FadeImg src={tmdbImg(artwork.backdrop, 'w1280')} srcSet={backdropSrcSet(artwork.backdrop)} sizes="100vw" className="h-full w-full object-cover object-top" />
        ) : item.backdrop ? (
          <FadeImg src={item.backdrop} className="h-full w-full object-cover object-top" />
        ) : poster ? (
          <img src={poster} alt="" className="h-full w-full scale-110 object-cover opacity-40 blur-2xl" />
        ) : null}
        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/45 to-black/25" />
        <div className="absolute inset-0 hidden bg-gradient-to-r from-black/85 via-black/40 to-transparent lg:block" />
      </div>

      <m.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE_OUT }} className="relative z-10 flex flex-col gap-6 px-4 pt-[calc(var(--sat)+92px)] lg:flex-row lg:items-end lg:gap-10 lg:px-12 lg:pt-[22vh]">
        {poster && <FadeImg src={poster} className="mx-auto aspect-[2/3] w-[168px] rounded-[14px] object-cover shadow-[0_24px_60px_-16px_rgb(0_0_0/0.9)] lg:mx-0 lg:w-[232px]" />}
        <div className="min-w-0 flex-1 text-center lg:text-left">
          {item.showTitle && <p className="t-subhead mb-1 font-semibold text-white/70">{item.showTitle}</p>}
          <h1 className="t-large text-balance lg:text-[clamp(2.25rem,3.6vw,3.5rem)] lg:leading-[1.06]">{item.title}</h1>
          <p className="t-footnote mt-2.5 flex flex-wrap items-center justify-center gap-x-2 font-medium text-white/70 lg:justify-start lg:text-[15px]">
            {!!item.rating && (
              <span className="inline-flex items-center gap-1 text-white">
                <Star className="h-3.5 w-3.5 fill-ios-yellow text-ios-yellow" /> {item.rating.toFixed(1)}
              </span>
            )}
            {meta.join(' · ')}
          </p>
          <div className="mt-6 flex justify-center lg:justify-start">
            {playing ? (
              <Link
                to={libraryWatchPath(playing)}
                state={{ item: playing }}
                data-tv-autofocus
                className="press inline-flex h-[50px] w-full max-w-[26rem] items-center justify-center gap-2 rounded-full bg-white px-10 text-[17px] font-semibold text-black lg:w-auto"
              >
                <Play className="h-5 w-5 fill-current" />
                {resumeAt ? 'Resume' : 'Play'}
                {item.kind === 'show' && ` ${episodeLabel(playing)}`}
                {resumeAt && item.kind !== 'show' ? <span className="font-medium text-black/55">{formatPlayerTime(resumeAt)}</span> : null}
              </Link>
            ) : isPending ? (
              <span className="skeleton h-[50px] w-full max-w-[14rem] rounded-full" />
            ) : null}
          </div>
          {overview && (
            <button type="button" onClick={() => setExpanded((v) => !v)} className={cn('t-subhead mt-6 max-w-[68ch] whitespace-pre-line text-left text-white/80 lg:text-[16px] lg:leading-[1.5]', !expanded && 'line-clamp-4')}>
              {overview}
            </button>
          )}
          <p className="t-footnote mt-4 text-label-2">From {source.name}</p>
        </div>
      </m.section>

      {item.kind === 'show' && <Episodes episodes={episodes} loading={isPending} startSeason={upNext?.season} />}
    </div>
  )
}

function Episodes({ episodes, loading, startSeason }: { episodes: LibraryItem[] | undefined; loading: boolean; startSeason?: number }) {
  const seasons = useMemo(() => [...new Set((episodes ?? []).map((e) => e.season ?? 1))].sort((a, b) => a - b), [episodes])
  const [picked, setPicked] = useState<number | null>(null)
  const season = picked ?? startSeason ?? seasons[0]
  if (loading)
    return (
      <div className="relative z-10 mt-10 grid gap-3 px-4 lg:grid-cols-2 lg:px-12" aria-hidden="true">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="skeleton h-[84px] rounded-[12px]" />
        ))}
      </div>
    )
  return (
    <section className="relative z-10 mt-10 px-4 lg:px-12">
      <h2 className="sr-only">Episodes</h2>
      {seasons.length > 1 && (
        <div className="no-scrollbar -mx-4 mb-4 flex gap-5 overflow-x-auto px-4 lg:mx-0 lg:px-0">
          {seasons.map((s) => (
            <button key={s} type="button" onClick={() => setPicked(s)} aria-current={s === season || undefined} className={cn('t-headline relative shrink-0 pb-1.5 transition-colors', s === season ? 'text-white' : 'text-label-3 hover:text-label-2')}>
              {s === 0 ? 'Specials' : `Season ${s}`}
              {s === season && <m.span layoutId="library-season" transition={spring} className="absolute inset-x-0 bottom-0 h-[2.5px] rounded-full bg-white" />}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-x-6 gap-y-2 lg:grid-cols-2">
        {(episodes ?? [])
          .filter((e) => (e.season ?? 1) === season)
          .map((e) => (
            <Link key={e.id} to={libraryWatchPath(e)} state={{ item: e }} className="tap -mx-2 flex items-center gap-3.5 rounded-[12px] p-2">
              <span className="skeleton relative aspect-video w-[132px] shrink-0 overflow-hidden rounded-[8px]">
                {(e.backdrop ?? e.poster) && <FadeImg src={e.backdrop ?? e.poster} loading="lazy" className="h-full w-full object-cover" />}
                {!!e.resumeS && !!e.runtimeS && (
                  <span className="absolute inset-x-0 bottom-0 h-[3px] bg-white/25">
                    <span className="block h-full bg-white" style={{ width: `${Math.min(100, (e.resumeS / e.runtimeS) * 100)}%` }} />
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="t-subhead line-clamp-2 font-semibold text-white">
                  {e.episode ? `${e.episode}. ` : ''}
                  {e.title}
                </span>
                <span className="t-footnote text-label-2">{runtime(e.runtimeS)}</span>
              </span>
              {e.watched && <Check className="h-4 w-4 shrink-0 text-label-2" aria-label="Watched" />}
            </Link>
          ))}
      </div>
    </section>
  )
}
