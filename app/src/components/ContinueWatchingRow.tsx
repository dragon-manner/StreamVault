import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Play, X } from 'lucide-react'
import { usePremiumHeadStart } from '@app/lib/premiumHeadStart'
import { CONTINUE_WATCHING_KEY, useContinueWatching, useWatchingAccount } from '@app/lib/useWatching'
import { forgetLibraryWatching, libraryWatching, removeWatching, watchedAt, type LibraryWatching, type WatchedItem, type WatchingEntry } from '@app/lib/watching'
import { useAppAuth } from '@app/auth/AppAuthProvider'
import { useArtwork } from '@app/library/artwork'
import { sourceById } from '@app/library/connections'
import { episodeLabel, libraryWatchPath } from '@app/library/LibraryCard'
import { Button } from './kit'
import { FadeImg, Row, titleOf, tmdbImg } from './media'

/** After Home settles, the first card's playback is got ready on Premium. */
const FIRST_HEAD_START_MS = 1500
/** A pointer resting this long on a card means it's about to be played. */
const HOVER_INTENT_MS = 200

type Shown = { at: number; entry: WatchingEntry } | { at: number; library: LibraryWatching }

/** The Library's unfinished films, but for those of a server since disconnected. */
const stillConnected = () => libraryWatching().filter((w) => sourceById(w.item.sourceId))

export function ContinueWatchingRow() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const account = useWatchingAccount()
  const { signIn } = useAppAuth()
  const { entries, state } = useContinueWatching()
  const [library, setLibrary] = useState(stillConnected)
  // Again once it's on screen: the player this came from notes its place as it goes
  useEffect(() => setLibrary(stillConnected()), [])
  const headStart = usePremiumHeadStart()
  const intent = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** What resuming this entry would play — got ready on Premium ahead of the tap. */
  const warm = (item: WatchedItem) =>
    headStart({ kind: item.mediaType, id: item.tmdbId, season: item.season ?? 1, episode: item.episode ?? 1 }, item.server)

  // The Library's films among the rest, by when each was left; the account's own order stands
  const shown = useMemo(() => {
    const all: Shown[] = entries.map((entry) => ({ at: watchedAt(entry.item), entry }))
    for (const w of library) {
      const place = all.findIndex((s) => s.at < w.at)
      all.splice(place < 0 ? all.length : place, 0, { at: w.at, library: w })
    }
    return all
  }, [entries, library])

  // The first card is what's most often resumed: ready it once Home has settled
  const first = entries[0]?.item
  useEffect(() => {
    if (!first) return
    const timer = setTimeout(
      () => headStart({ kind: first.mediaType, id: first.tmdbId, season: first.season ?? 1, episode: first.episode ?? 1 }, first.server),
      FIRST_HEAD_START_MS
    )
    return () => clearTimeout(timer)
  }, [first, headStart])
  useEffect(() => () => clearTimeout(intent.current), [])

  const signInAgain = state === 'signed-out' && (
    <div className="mx-5 my-6 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[14px] bg-grouped px-5 py-4 lg:mx-12" role="status">
      <p className="t-subhead min-w-0 flex-1 basis-60 text-label-2">Your sign-in has ended. What you watch is kept on this device until you sign in again.</p>
      <Button variant="tinted" onClick={() => void signIn({ returnTo: '/' })}>
        Sign In Again
      </Button>
    </div>
  )
  if (shown.length === 0) return signInAgain || null

  const resume = (item: WatchedItem) => {
    const params = new URLSearchParams()
    if (item.mediaType === 'tv') {
      params.set('s', String(item.season ?? 1))
      params.set('e', String(item.episode ?? 1))
    }
    // A hint, not a pick: an account with Premium starts on Premium regardless (lib/startServer)
    if (item.server) params.set('saved', item.server)
    navigate(`/watch/${item.mediaType}/${item.tmdbId}?${params}`)
  }

  const remove = async (item: WatchedItem) => {
    const other = (i: WatchedItem) => !(i.tmdbId === item.tmdbId && i.mediaType === item.mediaType)
    queryClient.setQueryData<{ entries: WatchingEntry[]; state: typeof state }>([CONTINUE_WATCHING_KEY, account.key, 'app'], (old) => old && { ...old, entries: old.entries.filter((e) => other(e.item)) })
    queryClient.setQueryData<WatchedItem[]>([CONTINUE_WATCHING_KEY, account.key, 'all'], (old) => old?.filter(other))
    try {
      await removeWatching(account, item)
    } catch {
      /* it's back with the next read, and can be taken off again */
    } finally {
      void queryClient.invalidateQueries({ queryKey: [CONTINUE_WATCHING_KEY] })
    }
  }

  return (
    <>
      {signInAgain}
      <Row title="Continue Watching">
        {shown.map((s) => {
          if ('library' in s) {
            const { item, progress } = s.library
            return (
              <LibraryWatchingCard
                key={`library-${item.sourceId}-${item.id}`}
                watching={s.library}
                progress={progress}
                onResume={() => navigate(libraryWatchPath(item), { state: { item } })}
                onRemove={() => {
                  forgetLibraryWatching(item)
                  setLibrary((all) => all.filter((w) => w !== s.library))
                }}
              />
            )
          }
          const { media, item } = s.entry
          return (
            <WatchingCard
              key={`${item.mediaType}-${item.tmdbId}`}
              title={titleOf(media)}
              image={tmdbImg(media.backdrop_path || media.poster_path, 'w780')}
              progress={item.progress}
              line={item.mediaType === 'tv' ? `Season ${item.season ?? 1}, Episode ${item.episode ?? 1}` : undefined}
              onResume={() => resume(item)}
              onRemove={() => void remove(item)}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') intent.current = setTimeout(() => warm(item), HOVER_INTENT_MS)
              }}
              onPointerLeave={() => clearTimeout(intent.current)}
              onPointerDown={() => warm(item)}
              onFocus={() => warm(item)}
            />
          )
        })}
      </Row>
    </>
  )
}

function LibraryWatchingCard({ watching: { item }, ...card }: { watching: LibraryWatching; progress: number; onResume: () => void; onRemove: () => void }) {
  const artwork = useArtwork(item)
  const art = artwork?.backdrop ?? artwork?.poster
  return <WatchingCard title={item.showTitle ?? item.title} image={art ? tmdbImg(art, 'w780') : (item.backdrop ?? item.poster)} line={item.kind === 'episode' ? episodeLabel(item) : undefined} {...card} />
}

type CardEvents = Pick<ComponentProps<'button'>, 'onPointerEnter' | 'onPointerLeave' | 'onPointerDown' | 'onFocus'>
function WatchingCard({ title, image, progress, line, onResume, onRemove, ...events }: { title: string; image?: string; progress: number; line?: string; onResume: () => void; onRemove: () => void } & CardEvents) {
  const percent = Math.max(4, Math.round(progress * 100))
  return (
    <div className="group/card relative w-[268px] shrink-0 lg:w-[330px] 2xl:w-[370px]">
      <button onClick={onResume} {...events} aria-label={`Resume ${title}`} className="press block w-full text-left">
        <span className="skeleton relative block aspect-video w-full overflow-hidden rounded-[10px] transition-transform duration-300 ease-[cubic-bezier(0.25,1,0.5,1)] [@media(hover:hover)]:group-hover/card:scale-[1.04]">
          <FadeImg src={image} loading="lazy" className="h-full w-full object-cover" />
          <span className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/70 to-transparent" />
          <span className="absolute inset-x-3 bottom-3 flex items-center gap-2">
            <Play className="h-3.5 w-3.5 shrink-0 fill-white text-white" />
            <span className="block h-[4px] flex-1 overflow-hidden rounded-full bg-white/30">
              <span className="block h-full rounded-full bg-white" style={{ width: `${percent}%` }} />
            </span>
          </span>
        </span>
        <span className="t-subhead mt-2 block truncate font-semibold text-white">{title}</span>
        <span className="t-footnote block truncate text-label-2">{line || `${100 - percent}% left`}</span>
      </button>
      <button
        onClick={onRemove}
        aria-label={`Remove ${title} from Continue Watching`}
        className="glass-button absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full text-white/90 transition-opacity lg:opacity-0 lg:group-hover/card:opacity-100"
      >
        <X className="h-3.5 w-3.5" strokeWidth={2.6} />
      </button>
    </div>
  )
}
